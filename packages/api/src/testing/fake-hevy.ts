// hevy falso en proceso para los tests: sustituye el fetch global y enruta hevy.com, api.hevyapp.com y
// developers.hevy.com a una app hono con oauth (codes de un uso, refresh tokens rotativos de un uso), los
// listados paginados (pageSize > 10 → 400), el feed de eventos, el GET y el PUT de una rutina y la spec con etag.
// cualquier otro host lanza: los tests nunca salen a la red
import { context, trace } from '@opentelemetry/api';
import { Hono, type Context } from 'hono';
import type { HevyBodyMeasurement, HevyRoutine, HevyTemplate, HevyWorkout } from '../services/hevy/client.js';

const HOSTS = new Set(['hevy.com', 'api.hevyapp.com', 'developers.hevy.com']);
const ACCESS_TTL_S = 3600;
const MAX_PAGE_SIZE = 10;
const MAX_TEMPLATE_PAGE_SIZE = 100;
const EPOCH = '1970-01-01T00:00:00Z';
export const FAKE_SPEC_ETAG = '"spec-v1"';
// lo que el GET de una rutina trae y su PUT no admite (spec de hevy): el PUT falso los rechaza con 400
const ROUTINE_READ_ONLY = { routine: ['id', 'created_at', 'updated_at'], exercise: ['index', 'title'], set: ['index'] } as const;
const ROUTINE_UPDATE_STEP_MS = 1000;

type Json = Record<string, unknown>;
const hasAny = (item: unknown, keys: readonly string[]): boolean => typeof item === 'object' && item !== null && keys.some((key) => key in item);

type RawEvent = Record<string, unknown> & { at: number };

interface FakeUser {
  id: string;
  username: string;
  workouts: Map<string, HevyWorkout>;
  events: RawEvent[];
  routines: HevyRoutine[];
  templates: HevyTemplate[];
  measurements: HevyBodyMeasurement[];
}

export const BUILTIN_TEMPLATES: HevyTemplate[] = ['bench', 'squat', 'deadlift', 'row', 'press', 'curl'].map((id) => ({
  id: id.toUpperCase(),
  title: id,
  type: 'weight_reps',
  primary_muscle_group: 'chest',
  secondary_muscle_groups: [],
  equipment: 'barbell',
  is_custom: false,
}));

const iso = (ms: number) => new Date(ms).toISOString();

export function makeWorkout(id: string, startMs: number, { updatedMs = startMs + 3_600_000, templates = ['BENCH', 'SQUAT'], title = `workout ${id}` } = {}): HevyWorkout {
  return {
    id,
    title,
    routine_id: null,
    description: null,
    start_time: iso(startMs),
    end_time: iso(startMs + 3_600_000),
    updated_at: iso(updatedMs),
    created_at: iso(startMs),
    media: [],
    exercises: templates.map((template, index) => ({
      index,
      title: template.toLowerCase(),
      notes: null,
      exercise_template_id: template,
      superset_id: null,
      sets: [{ index: 0, type: 'normal', weight_kg: 100, reps: 5, distance_meters: null, duration_seconds: null, rpe: 8, custom_metric: null }],
    })),
  };
}

// una rutina de hevy como la documenta su GET (sin notas de rutina): por ejercicio un calentamiento y `sets` series
// efectivas con su peso y rango; campos que jevi no conoce (de la rutina, del ejercicio, de la serie y de su rango) para
// ver que el PUT los devuelve tal cual. con `notes`, un GET que sí trae las notas de la rutina
export function makeRoutine(
  id: string,
  exercises: { template: string; weightKg: number; repMin: number; repMax: number; rest?: number; sets?: number }[],
  { updatedMs = Date.now() - 86_400_000, title = `routine ${id}`, notes }: { updatedMs?: number; title?: string; notes?: string } = {},
): HevyRoutine {
  return {
    id,
    title,
    folder_id: 7,
    updated_at: iso(updatedMs),
    created_at: iso(updatedMs - 86_400_000),
    ...(notes === undefined ? {} : { notes }),
    future_field: { kept: true },
    exercises: exercises.map(({ template, weightKg, repMin, repMax, rest = 120, sets = 3 }, index) => ({
      index,
      title: template.toLowerCase(),
      rest_seconds: rest,
      notes: `notas ${template}`,
      exercise_template_id: template,
      superset_id: null,
      tempo: '3-1-1',
      sets: [
        { index: 0, type: 'warmup', weight_kg: weightKg / 2, reps: 8, rep_range: null, distance_meters: null, duration_seconds: null, custom_metric: null },
        ...Array.from({ length: sets }, (_, i) => ({
          index: i + 1,
          type: 'normal',
          weight_kg: weightKg,
          reps: null,
          rep_range: { start: repMin, end: repMax, unit: 'reps' },
          distance_meters: null,
          duration_seconds: null,
          custom_metric: null,
          rest_hint: i,
        })),
      ],
    })),
  } as HevyRoutine;
}

// con `inflated`, hevy miente: anuncia ese page_count y sirve páginas vacías pasado el final
const pageOf = <T>(inflated: number | null, c: Context, items: T[], max: number, key: string) => {
  const page = Number(c.req.query('page') ?? 1);
  const size = Number(c.req.query('pageSize') ?? MAX_PAGE_SIZE);
  if (!(size >= 1 && size <= max && page >= 1)) return c.json({ error: 'pageSize' }, 400);
  const pageCount = inflated ?? Math.ceil(items.length / size);
  if (page > Math.max(1, pageCount)) return c.json({ error: 'not found' }, 404);
  return c.json({ page, page_count: pageCount, [key]: items.slice((page - 1) * size, page * size) });
};

export function installFakeHevy() {
  const users = new Map<string, FakeUser>();
  const codes = new Map<string, string>();
  const access = new Map<string, { user: string; expiresAt: number }>();
  const refresh = new Map<string, string>();
  const calls: string[] = [];
  const failures: number[] = [];
  let issued = 0;
  const state = {
    refreshCalls: 0,
    tokenDelayMs: 0,
    workoutDelayMs: 0,
    spec: '{"openapi":"3.0.0"}',
    specEtag: FAKE_SPEC_ETAG,
    // secreto que hevy espera si difiere del de jevi (rotado en el portal); null: el de HEVY_CLIENT_SECRET
    clientSecret: null as string | null,
    // último formulario recibido en /api/token
    lastTokenForm: null as URLSearchParams | null,
    inflatedPageCount: null as number | null,
    // los cuerpos de PUT de rutina recibidos, tal cual
    routinePuts: [] as Json[],
    // el PUT responde 200 sin aplicar nada (hevy lo ignora)
    routinePutIgnored: false,
    // el siguiente PUT responde `status`, aplicándolo o no
    routinePutFailure: null as { status: number; applied: boolean } | null,
    // hevy guarda otra cosa que lo enviado (normaliza, pierde un campo o una serie)
    routinePutTransform: null as ((routine: HevyRoutine) => void) | null,
    // el PUT no responde hasta que se resuelve (una escritura en curso)
    routinePutHold: null as Promise<void> | null,
    // las llamadas hechas dentro de un span activo (las que el fetch instrumentado trazaría y llevarían traceparent)
    traced: [] as string[],
  };

  const issue = (user: string) => {
    issued += 1;
    const tokens = { access_token: `at-${issued}`, refresh_token: `rt-${issued}`, expires_in: ACCESS_TTL_S };
    access.set(tokens.access_token, { user, expiresAt: Date.now() + ACCESS_TTL_S * 1000 });
    refresh.set(tokens.refresh_token, user);
    return tokens;
  };

  const owner = (c: Context): FakeUser | null => {
    const token = c.req.header('authorization')?.replace(/^Bearer /, '') ?? '';
    const grant = access.get(token);
    return grant && grant.expiresAt > Date.now() ? (users.get(grant.user) ?? null) : null;
  };

  const app = new Hono();
  app.use('*', async (c, next) => {
    const url = new URL(c.req.url);
    calls.push(`${c.req.method} ${url.pathname}${url.search}`);
    const status = failures.shift();
    return status ? c.body(null, status as 429) : next();
  });

  app.post('/hevy.com/api/token', async (c) => {
    if (state.tokenDelayMs) await new Promise((r) => setTimeout(r, state.tokenDelayMs));
    const form = new URLSearchParams(await c.req.text());
    state.lastTokenForm = form;
    if (form.get('client_id') !== process.env.HEVY_CLIENT_ID || form.get('client_secret') !== (state.clientSecret ?? process.env.HEVY_CLIENT_SECRET)) {
      return c.json({ error: 'invalid_client' }, 401);
    }
    if (form.get('grant_type') === 'authorization_code') {
      const user = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? '');
      if (!user) return c.json({ error: 'invalid_grant' }, 400);
      return c.json({ ...issue(user), token_type: 'Bearer', user_id: user, username: users.get(user)!.username, profile_pic: null });
    }
    state.refreshCalls += 1;
    const user = refresh.get(form.get('refresh_token') ?? '');
    refresh.delete(form.get('refresh_token') ?? '');
    if (!user) return c.json({ error: 'invalid_grant' }, 400);
    return c.json({ ...issue(user), token_type: 'Bearer', user_id: user });
  });

  app.get('/developers.hevy.com/openapi.json', (c) =>
    c.req.header('if-none-match') === state.specEtag ? c.body(null, 304) : c.body(state.spec, 200, { etag: state.specEtag, 'content-type': 'application/json' }),
  );

  const api = new Hono<{ Variables: { user: FakeUser } }>();
  api.use('*', async (c, next) => {
    const user = owner(c);
    if (!user) return c.text('Unauthorized', 401);
    c.set('user', user);
    return next();
  });
  api.get('/user/info', (c) => {
    const { id, username } = c.get('user');
    return c.json({ data: { id, username, name: username, url: `https://hevy.com/user/${username}`, weight_unit: 'kg', distance_unit: 'kilometers', is_pro: true } });
  });
  api.get('/workouts', (c) => {
    const items = [...c.get('user').workouts.values()].sort((a, b) => b.created_at!.localeCompare(a.created_at!));
    return pageOf(state.inflatedPageCount, c, items, MAX_PAGE_SIZE, 'workouts');
  });
  api.get('/workouts/events', (c) => {
    const since = Date.parse(c.req.query('since') ?? EPOCH);
    const items = c.get('user').events.filter((e) => e.at >= since).sort((a, b) => b.at - a.at).map(({ at: _at, ...event }) => event);
    return pageOf(state.inflatedPageCount, c, items, MAX_PAGE_SIZE, 'events');
  });
  api.get('/workouts/:id', async (c) => {
    if (state.workoutDelayMs) await new Promise((r) => setTimeout(r, state.workoutDelayMs));
    const workout = c.get('user').workouts.get(c.req.param('id'));
    return workout ? c.json(workout) : c.json({ error: 'not found' }, 404);
  });
  api.get('/routines', (c) => pageOf(state.inflatedPageCount, c, c.get('user').routines, MAX_PAGE_SIZE, 'routines'));
  api.get('/routines/:id', (c) => {
    const routine = c.get('user').routines.find((r) => r.id === c.req.param('id'));
    return routine ? c.json({ routine }) : c.json({ error: 'not found' }, 404);
  });
  // como hevy: el cuerpo es {routine} sin los campos de solo lectura (400 si llega alguno), se guarda tal cual
  // (también lo desconocido) con su id, su created_at, el index de cada ejercicio y serie, el título de cada ejercicio
  // y un updated_at que siempre crece
  api.put('/routines/:id', async (c) => {
    const user = c.get('user');
    const at = user.routines.findIndex((r) => r.id === c.req.param('id'));
    if (at < 0) return c.json({ error: 'not found' }, 404);
    const body = (await c.req.json().catch(() => null)) as { routine?: Json & { exercises?: (Json & { sets?: Json[] })[] } } | null;
    const routine = body?.routine;
    const exercises = routine?.exercises;
    if (!routine || !Array.isArray(exercises) || exercises.some((e) => typeof e.exercise_template_id !== 'string' || !Array.isArray(e.sets))) return c.json({ error: 'invalid body' }, 400);
    const readOnly = hasAny(routine, ROUTINE_READ_ONLY.routine) || exercises.some((e) => hasAny(e, ROUTINE_READ_ONLY.exercise) || e.sets!.some((set) => hasAny(set, ROUTINE_READ_ONLY.set)));
    if (readOnly) return c.json({ error: 'read-only field' }, 400);
    state.routinePuts.push(body as Json);
    await state.routinePutHold;
    const failure = state.routinePutFailure;
    state.routinePutFailure = null;
    const current = user.routines[at]!;
    if (!state.routinePutIgnored && (!failure || failure.applied)) {
      const titleOf = (templateId: string) =>
        current.exercises?.find((e) => e.exercise_template_id === templateId)?.title ?? [...BUILTIN_TEMPLATES, ...user.templates].find((t) => t.id === templateId)?.title ?? null;
      user.routines[at] = {
        ...routine,
        id: current.id,
        created_at: current.created_at,
        updated_at: iso(Math.max(Date.now(), Date.parse(current.updated_at!) + ROUTINE_UPDATE_STEP_MS)),
        exercises: exercises.map((e, index) => ({ ...e, index, title: titleOf(e.exercise_template_id as string), sets: e.sets!.map((set, i) => ({ ...set, index: i })) })),
      } as HevyRoutine;
      state.routinePutTransform?.(user.routines[at]!);
    }
    return failure ? c.body(null, failure.status as 503) : c.json({ routine: user.routines[at] });
  });
  api.get('/exercise_templates', (c) => pageOf(state.inflatedPageCount, c, [...BUILTIN_TEMPLATES, ...c.get('user').templates], MAX_TEMPLATE_PAGE_SIZE, 'exercise_templates'));
  api.get('/exercise_templates/:id', (c) => {
    const template = [...BUILTIN_TEMPLATES, ...c.get('user').templates].find((t) => t.id === c.req.param('id'));
    return template ? c.json(template) : c.json({ error: 'not found' }, 404);
  });
  api.get('/body_measurements', (c) => pageOf(state.inflatedPageCount, c, [...c.get('user').measurements].sort((a, b) => b.date.localeCompare(a.date)), MAX_PAGE_SIZE, 'body_measurements'));
  app.route('/api.hevyapp.com/v1', api);

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (!HOSTS.has(url.host)) throw new Error(`red bloqueada en los tests: ${url.origin}`);
    if (trace.getSpan(context.active())) state.traced.push(`${request.method} ${url.host}${url.pathname}`);
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    return app.fetch(new Request(`http://fake/${url.host}${url.pathname}${url.search}`, { method: request.method, headers: request.headers, body }));
  };

  const user = (id: string): FakeUser => {
    const found = users.get(id);
    if (!found) throw new Error(`usuario falso ${id} inexistente`);
    return found;
  };

  return {
    state,
    calls,
    restore: () => {
      globalThis.fetch = realFetch;
    },
    addUser(id: string, username = id): void {
      users.set(id, { id, username, workouts: new Map(), events: [], routines: [], templates: [], measurements: [] });
    },
    /** code de autorización de un uso para el usuario */
    code(id: string): string {
      const code = `code-${id}-${codes.size}-${issued}`;
      codes.set(code, id);
      return code;
    },
    /** guarda o edita un entreno y deja su evento `updated` */
    putWorkout(id: string, workout: HevyWorkout): void {
      user(id).workouts.set(workout.id!, workout);
      user(id).events.push({ type: 'updated', workout, at: Date.parse(workout.updated_at!) });
    },
    deleteWorkout(id: string, workoutId: string, at: number): void {
      user(id).workouts.delete(workoutId);
      user(id).events.push({ type: 'deleted', id: workoutId, deleted_at: iso(at), at });
    },
    /** un evento crudo (formas desconocidas) */
    pushEvent(id: string, event: Record<string, unknown>, at: number): void {
      user(id).events.push({ ...event, at });
    },
    setRoutines(id: string, routines: HevyRoutine[]): void {
      user(id).routines = routines;
    },
    routine: (id: string, routineId: string): HevyRoutine | null => user(id).routines.find((r) => r.id === routineId) ?? null,
    setMeasurements(id: string, measurements: HevyBodyMeasurement[]): void {
      user(id).measurements = measurements;
    },
    addTemplate(id: string, template: HevyTemplate): void {
      user(id).templates.push(template);
    },
    /** los siguientes `count` requests responden `status` */
    failNext(status: number, count = 1): void {
      failures.push(...Array.from({ length: count }, () => status));
    },
    /** caduca los access tokens vigentes en el lado de hevy */
    expireAccessTokens(): void {
      access.forEach((grant) => {
        grant.expiresAt = 0;
      });
    },
    /** revoca los refresh tokens vigentes (acceso retirado en hevy) */
    revokeRefreshTokens(): void {
      refresh.clear();
    },
    count: (prefix: string): number => calls.filter((call) => call.startsWith(prefix)).length,
  };
}

export type FakeHevy = ReturnType<typeof installFakeHevy>;
