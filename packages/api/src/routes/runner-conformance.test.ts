// la conformidad del cable agent-runner/0 (runConformance de @platform/runner-host/testing) contra el host de jevi,
// servido en loopback con su origen sacado de la petición: el daemon sintético con el perfil de jevi y, con
// JEVI_CONFORMANCE_DAEMON_DIR (un duckhunt-runner instalado: <dir>/dist/index.js), el de verdad. con el claude falso de la
// conformidad (su --help no lista --model ni --effort) el perfil de jevi lo deja idle; con uno que sí los lista, reclama
// el ping y la comida con foto (baja el adjunto) y los cierra. siempre con un home temporal y parado por su pid exacto.
// sin esa variable no sale de loopback
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { RUN_STATUS } from '@platform/runner-host';
import { V0_FEATURE, V0_OPTIONAL_ENDPOINT } from '@platform/runner-protocol';
import { runConformance, type ConformanceDriver, type ConformanceUser } from '@platform/runner-host/testing';
import app from '../app.js';
import { createMealEstimate, setMealEstimateRun } from '../queries/meal-estimates.js';
import { runnerHost, runnerOAuth } from '../services/agent/runner.js';
import { grantAiConsent, savePhoto } from '../testing/agent-env.js';
import { testUser } from '../testing/hevy-env.js';
import { nutritionTestEnv } from '../testing/nutrition-env.js';
import { approveAuthorize, pairCredential } from '../testing/runner-daemon.js';
import { AGENT_DISCOVERY_FEATURES, AGENT_TOOL } from '../constants.js';

const env = nutritionTestEnv('jevi-conformance-');
// la conformidad habla por http de verdad (loopback): sin el off falso, que bloquea la red, y sin origen fijo
env.off.restore();
delete process.env.PUBLIC_BASE_URL;
after(env.cleanup);

const DAY = '2026-12-10';
const DAEMON_DIR = process.env.JEVI_CONFORMANCE_DAEMON_DIR;
const DAEMON_WAIT_MS = 60_000;
// el daemon de verdad reclama cada 5 s: tres vueltas sin trabajo bastan para «idle»
const IDLE_WAIT_MS = 15_000;
const DAEMON_POLL_MS = 250;
const DAEMON_STOP_MS = 10_000;
// un claude que lista los flags que jevi necesita (model, effort y el perfil read) y dice tener una suscripción; un
// run de verdad falla al momento, sin red
const CAPABLE_CLAUDE = `#!/bin/sh
case "$1" in
  --version) echo "2.1.346 (Claude Code)";;
  --help) printf '%s\\n' --model --effort --permission-mode --strict-mcp-config --disallowedTools --setting-sources;;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}';;
  *) echo "claude falso de jevi" >&2; exit 1;;
esac
`;
const DAEMON_DIRS = ['home', 'config', 'state', 'runtime', 'cache', 'data', 'runner', 'bin', 'tmp'] as const;
// lo que el perfil de jevi no cumple a propósito, con su porqué: el caso entero falla en su primera comprobación
const KNOWN_GAPS: Readonly<Record<string, string>> = {
  'mcp: token per-run, uno sin run, uno ajeno y uno de otra audiencia': 'ask_user: jevi no registra las preguntas del kit (questions-lite fuera)',
};

const users = Object.fromEntries(
  (['a', 'b'] as const).map((key) => {
    const user = testUser(`conformance-${key}`);
    grantAiConsent(user.userId);
    return [key, user];
  }),
) as Record<ConformanceUser, { userId: number; token: string }>;
const publicIdOf = (run: { publicId: string | null }): string => {
  assert.ok(run.publicId, 'el kit pone el id público al crear');
  return run.publicId;
};
const machineOf = (user: ConformanceUser, clientId: string) => runnerHost.machines.list(users[user].userId).find((m) => m.clientId === clientId);

// un ping (sin salud), o una comida con foto si pide adjunto
const driver: ConformanceDriver = {
  approve: (user, url) => approveAuthorize(users[user].token, url),
  async createRun(user, opts = {}) {
    const { userId } = users[user];
    const requires = opts.requires ? { requires: [...opts.requires] } : {};
    if (!opts.attachment) return publicIdOf(runnerHost.runs.create({ userId, kind: 'ping', ...requires, ext: { subjectKind: null, subjectId: null } }));
    const estimate = createMealEstimate(userId, { localDate: DAY, slot: 'lunch', input: 'photo', inputText: null });
    await savePhoto(userId, estimate.id);
    const run = runnerHost.runs.create({ userId, kind: 'meal', ...requires, ext: { subjectKind: 'meal_estimate', subjectId: estimate.id } });
    setMealEstimateRun(userId, estimate.id, run.id);
    return publicIdOf(run);
  },
  confirmMachine(user, clientId) {
    const machine = machineOf(user, clientId);
    return machine !== undefined && runnerHost.machines.confirm(users[user].userId, machine.id) !== null;
  },
  // lo que hace «revocar» en los ajustes; un cliente que nunca reclamó no tiene máquina: se revoca su credencial
  withdrawConsent(user, clientId) {
    const machine = machineOf(user, clientId);
    if (machine) runnerHost.machines.unpair(users[user].userId, machine.id);
    else runnerOAuth.tokens.revokeClient(users[user].userId, clientId);
  },
  run(user, publicId) {
    const run = runnerHost.runs.getByPublicId(users[user].userId, publicId);
    return run && { status: run.status, segment: run.segment };
  },
  // un ping no propone comidas
  deniedTool: { name: AGENT_TOOL.proposeMeal, arguments: {} },
};

test(`conformidad del host de jevi${DAEMON_DIR ? ' con duckhunt-runner de verdad' : ''}`, { timeout: DAEMON_WAIT_MS * 3 }, async () => {
  const report = await runConformance({
    app: { fetch: (req) => app.fetch(req) },
    driver,
    features: AGENT_DISCOVERY_FEATURES,
    ...(DAEMON_DIR ? { daemon: { dir: DAEMON_DIR, expect: 'idle' as const, waitMs: IDLE_WAIT_MS } } : {}),
  });
  report.cases.forEach((c) => console.log(`[conformance] ${c.ok ? 'ok' : 'FALLA'} ${c.name}${c.skipped ? ` (saltado: ${c.skipped})` : ''}${c.error ? `: ${c.error}` : ''}`));
  const failed = report.cases.filter((c) => !c.ok);
  assert.deepEqual(
    failed.map((c) => c.name),
    Object.keys(KNOWN_GAPS),
    'solo fallan los huecos conocidos',
  );
  assert.ok(failed.every((c) => c.error?.includes('ask_user')), 'y por lo que dicen');
  assert.deepEqual(
    report.cases.filter((c) => c.skipped).map((c) => c.name),
    [],
    'nada se salta',
  );
  if (DAEMON_DIR) assert.ok(report.cases.some((c) => c.name.startsWith('daemon de verdad') && c.ok));
});

// la app en loopback (la ve el daemon de verdad), contando las bajadas de adjuntos que sirve
async function serveApp() {
  const downloads: string[] = [];
  const attachmentRe = new RegExp(`^${V0_OPTIONAL_ENDPOINT.attachment.replace('{id}', '[^/]+').replace('{n}', '\\d+')}$`);
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', async () => {
      const headers = Object.entries(req.headers).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v] as [string, string]] : []));
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks);
      const out = await app.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body }));
      if (out.ok && attachmentRe.test(req.url ?? '')) downloads.push(req.url ?? '');
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(Buffer.from(await out.arrayBuffer()));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { base: `http://127.0.0.1:${(server.address() as { port: number }).port}`, server, downloads };
}

async function stopDaemon(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), DAEMON_STOP_MS);
  await exited;
  clearTimeout(timer);
}

test('duckhunt-runner de verdad con un claude capaz: reclama el ping y la comida con foto, baja el adjunto y los cierra', { skip: !DAEMON_DIR && 'sin JEVI_CONFORMANCE_DAEMON_DIR', timeout: DAEMON_WAIT_MS * 2 }, async () => {
  const user = testUser('conformance-capable');
  grantAiConsent(user.userId);
  const { base, server, downloads } = await serveApp();
  const root = mkdtempSync(join(tmpdir(), 'jevi-daemon-'));
  let child: ChildProcess | null = null;
  const log: string[] = [];
  try {
    const credential = await pairCredential(user.userId, base);
    const dirs = Object.fromEntries(DAEMON_DIRS.map((name) => [name, join(root, name)])) as Record<(typeof DAEMON_DIRS)[number], string>;
    Object.values(dirs).forEach((dir) => mkdirSync(dir, { mode: 0o700 }));
    writeFileSync(join(dirs.bin, 'claude'), CAPABLE_CLAUDE);
    chmodSync(join(dirs.bin, 'claude'), 0o755);
    const config = join(root, 'duckhunt-runner.json');
    const platform = { protocol: 'agent-runner/0', credential: { baseUrl: base, clientId: credential.clientId, refreshToken: credential.refreshToken } };
    writeFileSync(config, JSON.stringify({ version: 2, label: 'jevi-conformance', platforms: { jevi: platform } }), { mode: 0o600 });

    const ping = publicIdOf(runnerHost.runs.create({ userId: user.userId, kind: 'ping', ext: { subjectKind: null, subjectId: null } }));
    const estimate = createMealEstimate(user.userId, { localDate: DAY, slot: 'lunch', input: 'photo', inputText: null });
    await savePhoto(user.userId, estimate.id);
    const mealRun = runnerHost.runs.create({ userId: user.userId, kind: 'meal', requires: [V0_FEATURE.attachments], ext: { subjectKind: 'meal_estimate', subjectId: estimate.id } });
    setMealEstimateRun(user.userId, estimate.id, mealRun.id);
    const meal = publicIdOf(mealRun);

    const isolated = {
      HOME: dirs.home,
      XDG_CONFIG_HOME: dirs.config,
      XDG_STATE_HOME: dirs.state,
      XDG_RUNTIME_DIR: dirs.runtime,
      XDG_CACHE_HOME: dirs.cache,
      XDG_DATA_HOME: dirs.data,
      TMPDIR: dirs.tmp,
      DUCKHUNT_RUNNER_CONFIG: config,
      DUCKHUNT_RUNNER_HOME: dirs.runner,
      PATH: dirs.bin,
    };
    child = spawn(process.execPath, [join(DAEMON_DIR!, 'dist', 'index.js'), 'start'], { cwd: dirs.home, env: isolated, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout?.on('data', (chunk: Buffer) => log.push(chunk.toString()));
    child.stderr?.on('data', (chunk: Buffer) => log.push(chunk.toString()));
    const until = async (what: string, ok: () => boolean) => {
      const deadline = Date.now() + DAEMON_WAIT_MS;
      while (!ok()) {
        assert.equal(child!.exitCode, null, `el daemon salió esperando ${what}: ${log.join('').slice(-800)}`);
        assert.ok(Date.now() < deadline, `${what} tras ${DAEMON_WAIT_MS} ms: ${log.join('').slice(-800)}`);
        await wait(DAEMON_POLL_MS);
      }
    };
    await until('su máquina', () => runnerHost.machines.list(user.userId).some((m) => m.clientId === credential.clientId));
    const machine = runnerHost.machines.list(user.userId).find((m) => m.clientId === credential.clientId)!;
    runnerHost.machines.confirm(user.userId, machine.id);
    const closed = (id: string) => {
      const run = runnerHost.runs.getByPublicId(user.userId, id);
      return run !== null && (run.segment ?? 0) >= 1 && run.status !== RUN_STATUS.running;
    };
    await until('los dos runs reclamados y cerrados por el cable', () => closed(ping) && closed(meal));
    assert.equal(downloads.length >= 1, true, 'el daemon bajó la foto del run de la comida');
  } finally {
    await stopDaemon(child);
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
