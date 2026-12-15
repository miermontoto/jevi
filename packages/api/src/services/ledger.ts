// re-aplicar el ledger de borrados tras restaurar un backup: cada borrado de las otras bases que esta no tiene se repite
// en orden, con su instante y por el mismo camino que el de verdad (borrar la cuenta, retirar un consentimiento,
// desconectar hevy, purge-hevy --all), así que su apunte queda idéntico y repetir el replay no hace nada. uno de un
// titular que aquí no existe solo se apunta. uno que esta ya tiene fue anterior a la copia: repetirlo borraría lo que el
// titular registró después de él. el plan se hace sin escribir (la simulación del cli) y se niega con una fuente de
// otra instalación; al aplicarlo, los ids de titular de las otras bases quedan reservados antes que nada, un apunte
// inválido para el replay entero sin aplicar ninguno y el barrido de fotos borra los blobs que ya no cita nadie
import { AI_PROCESSING_CONSENT, DELETION_SCOPES, HEALTH_DATA_CONSENT, type DeletionScope } from '@jevi/contracts';
import { purgeAllHevyData } from '../queries/hevy.js';
import { hasLedgerEntry, insertLedgerEntry, reserveUserIds, setInstanceId, type LedgerEntry, type LedgerFile, type LedgerUser } from '../queries/ledger.js';
import { getUser } from '../queries/users.js';
import { deleteAccount } from './account.js';
import { mealPhotos } from './agent/photos.js';
import { withdrawUserConsent } from './consents.js';
import { disconnectHevy } from './hevy/connect.js';
import { DELETION_SUBJECT_ALL, DELETION_SUBJECT_USER_PREFIX } from '../constants.js';

const NO_USERS = 0;
const ALL_SCOPE: DeletionScope = 'hevy';
const ACCOUNT_SCOPE: DeletionScope = 'account';
const USER_SUBJECT_RE = new RegExp(`^${DELETION_SUBJECT_USER_PREFIX}[1-9]\\d*$`);
const REPLAY: Readonly<Record<DeletionScope, (userId: number, at: Date) => unknown>> = {
  account: deleteAccount,
  hevy: disconnectHevy,
  health: (userId, at) => withdrawUserConsent(userId, HEALTH_DATA_CONSENT, at),
  ai: (userId, at) => withdrawUserConsent(userId, AI_PROCESSING_CONSENT, at),
};

const entryKey = ({ subject, scope, at }: LedgerEntry): string => JSON.stringify([subject, scope, at.getTime()]);
const userKey = ({ id, sub }: LedgerUser): string => JSON.stringify([id, sub]);
// un titular (user:N, N > 0) con un alcance conocido, o todos con el de hevy (purge-hevy --all), en un instante válido
const isValidEntry = ({ subject, scope, at }: LedgerEntry): boolean =>
  !Number.isNaN(at.getTime()) &&
  (subject === DELETION_SUBJECT_ALL ? scope === ALL_SCOPE : USER_SUBJECT_RE.test(subject) && (DELETION_SCOPES as readonly string[]).includes(scope));

export interface ReplayPlan {
  // por qué no se re-aplica (una fuente de otra instalación o sin id); null si se puede
  refusal: string | null;
  // titulares del destino que también están en las fuentes (mismo id y sub)
  overlap: number;
  // el id de instalación que toma un destino de antes de app_meta
  adopt: string | null;
  pending: LedgerEntry[];
  invalid: LedgerEntry[];
  known: number;
  byScope: Record<DeletionScope, number>;
  lastUserId: number;
}

export interface ReplayResult {
  applied: number;
  // de un titular que no está en esta base: solo se apuntan
  recordedOnly: number;
}

// las fuentes deben ser de la instalación del destino; uno de antes de app_meta lo es si todo su ledger está en ellas,
// comparte al menos un titular con ellas (un ledger vacío no prueba nada) y cada titular suyo está en ellas o se borró
// en ellas (un apunte account)
function lineage(target: LedgerFile, sources: readonly LedgerFile[]): Pick<ReplayPlan, 'refusal' | 'adopt' | 'overlap'> {
  const sourceUsers = new Set(sources.flatMap((source) => source.users.map(userKey)));
  const overlap = target.users.filter((user) => sourceUsers.has(userKey(user))).length;
  const refuse = (refusal: string) => ({ refusal, adopt: null, overlap });
  const unstamped = sources.find((source) => source.instanceId === null);
  if (unstamped) return refuse(`${unstamped.path} no tiene id de instalación (es de antes de app_meta)`);
  const expected = target.instanceId ?? sources[0]!.instanceId!;
  const foreign = sources.find((source) => source.instanceId !== expected);
  if (foreign) return refuse(`${foreign.path} es de otra instalación (${foreign.instanceId}, no ${expected})`);
  if (target.instanceId !== null) return { refusal: null, adopt: null, overlap };
  const known = new Set(sources.flatMap((source) => source.entries.map(entryKey)));
  if (!target.entries.every((entry) => known.has(entryKey(entry)))) return refuse(`${target.path} no tiene id de instalación y su ledger tiene borrados que las fuentes no: no es una copia suya`);
  const deleted = new Set(sources.flatMap((source) => source.entries.filter((entry) => entry.scope === ACCOUNT_SCOPE).map((entry) => entry.subject)));
  const strangers = target.users.filter((user) => !sourceUsers.has(userKey(user)) && !deleted.has(`${DELETION_SUBJECT_USER_PREFIX}${user.id}`)).length;
  if (!overlap || strangers) return refuse(`${target.path} no tiene id de instalación y sus titulares no son los de las fuentes (${overlap} en común, ${strangers} desconocidos): no es una copia suya`);
  return { refusal: null, adopt: expected, overlap };
}

/** qué re-aplicaría `sources` sobre `target`, sin escribir nada */
export function planReplay(target: LedgerFile, sources: readonly LedgerFile[]): ReplayPlan {
  const inTarget = new Set(target.entries.map(entryKey));
  const all = [...new Map(sources.flatMap((source) => source.entries).map((entry) => [entryKey(entry), entry])).values()];
  const pending = all.filter((entry) => !inTarget.has(entryKey(entry))).sort((a, b) => a.at.getTime() - b.at.getTime());
  return {
    ...lineage(target, sources),
    pending,
    invalid: all.filter((entry) => !isValidEntry(entry)),
    known: all.length - pending.length,
    byScope: Object.fromEntries(DELETION_SCOPES.map((scope) => [scope, pending.filter((entry) => entry.scope === scope).length])) as Record<DeletionScope, number>,
    lastUserId: Math.max(NO_USERS, target.lastUserId, ...sources.map((source) => source.lastUserId)),
  };
}

/** aplica `plan` sobre esta base (la de DATABASE_PATH, la que leyó el plan como destino) */
export async function applyReplay(plan: ReplayPlan): Promise<ReplayResult> {
  if (plan.refusal) throw new Error(plan.refusal);
  if (plan.adopt) setInstanceId(plan.adopt);
  // antes que nada: aunque el replay se pare, ningún id de la base perdida se vuelve a dar
  reserveUserIds(plan.lastUserId);
  if (plan.invalid.length) throw new Error(`${plan.invalid.length} apuntes inválidos en las fuentes: no se aplica ninguno`);
  let recordedOnly = 0;
  for (const entry of plan.pending) {
    // ya lo apuntó otro del mismo instante (retirar el de salud apunta también hevy)
    if (hasLedgerEntry(entry)) continue;
    const userId = entry.subject === DELETION_SUBJECT_ALL ? null : Number(entry.subject.slice(DELETION_SUBJECT_USER_PREFIX.length));
    if (userId === null) purgeAllHevyData(entry.at);
    else if (getUser(userId)) await REPLAY[entry.scope](userId, entry.at);
    else recordedOnly += 1;
    // el camino de verdad ya lo apuntó; sin titular, aquí
    insertLedgerEntry(entry);
  }
  await mealPhotos().sweep(Date.now());
  return { applied: plan.pending.length, recordedOnly };
}
