// operador: replay-ledger --from <db> [--from <db>…] [--apply] re-aplica sobre la base restaurada (DATABASE_PATH) los
// borrados de los ledgers de otras bases de esta instalación que ella no tiene: la de antes de restaurar y cualquier
// backup más nuevo ya descifrado (solo se leen). sin --apply es una simulación que no escribe nada (ni migra el
// destino). con el servicio parado, antes de arrancarlo (el procedimiento entero, en CLAUDE.md):
// docker compose run --rm --no-deps jevi node dist/replay-ledger.js --from /app/data/jevi.pre-restore.db [--apply]
import { resolve } from 'node:path';
import { DELETION_SCOPES } from '@jevi/contracts';
import { closeDb } from '../db/connection.js';
import { readLedgerFile } from '../queries/ledger.js';
import { applyReplay, planReplay } from '../services/ledger.js';
import { DB_DEFAULT_PATH } from '../constants.js';

const FROM_FLAG = '--from';
const APPLY_FLAG = '--apply';
const USAGE_EXIT = 2;
const FAILED_EXIT = 1;
const INVALID_SHOWN = 5;
const TAG = 'replay-ledger:';

const args = process.argv.slice(2);
const apply = args.includes(APPLY_FLAG);
const rest = args.filter((arg) => arg !== APPLY_FLAG);
const sources = rest.flatMap((arg, i) => (arg === FROM_FLAG && rest[i + 1] ? [rest[i + 1]!] : []));
if (!sources.length || sources.length * 2 !== rest.length) {
  console.error(`uso: replay-ledger ${FROM_FLAG} <db> [${FROM_FLAG} <db>…] [${APPLY_FLAG}]`);
  process.exit(USAGE_EXIT);
}

// la misma ruta que abre @platform/db
const targetPath = resolve(process.cwd(), process.env.DATABASE_PATH || DB_DEFAULT_PATH);
const target = readLedgerFile(targetPath);
const files = sources.map(readLedgerFile);
const plan = planReplay(target, files);
console.log(`${TAG} destino ${targetPath} (instalación ${target.instanceId ?? 'sin id'}, ${target.entries.length} apuntes, ${plan.overlap} de ${target.users.length} titulares en las fuentes)`);
files.forEach((file) => console.log(`${TAG} fuente ${file.path} (instalación ${file.instanceId ?? 'sin id'}, ${file.entries.length} apuntes)`));
if (plan.refusal) {
  console.error(`${TAG} ${plan.refusal}; no se cambia nada`);
  process.exit(FAILED_EXIT);
}
if (plan.adopt) console.log(`${TAG} el destino es de antes de app_meta: toma la instalación ${plan.adopt}`);
console.log(`${TAG} por re-aplicar ${DELETION_SCOPES.map((scope) => `${scope} ${plan.byScope[scope]}`).join(', ')} (${plan.pending.length}); ya estaban ${plan.known}`);
plan.invalid.slice(0, INVALID_SHOWN).forEach(({ subject, scope, at }) => console.error(`${TAG} apunte inválido: ${JSON.stringify({ subject, scope, at })}`));
if (!apply) {
  console.log(`${TAG} simulación: no se ha cambiado nada; repítelo con ${APPLY_FLAG}`);
  process.exit(plan.invalid.length ? FAILED_EXIT : 0);
}
try {
  const { applied, recordedOnly } = await applyReplay(plan);
  console.log(`${TAG} ${applied} borrados re-aplicados (${recordedOnly} solo apuntados: su titular no está en esta base)`);
} catch (err) {
  console.error(`${TAG} ${(err as Error).message}`);
  process.exitCode = FAILED_EXIT;
} finally {
  closeDb();
}
