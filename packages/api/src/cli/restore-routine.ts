// operador: restore-routine <proposalId> [--force] vuelve a escribir en hevy la rutina de justo antes del PUT de esa
// propuesta (hevy_before_json), con el GET → PUT → re-GET de aplicar. si la rutina cambió desde esa escritura se niega
// salvo con --force. usa DATABASE_PATH y la configuración de hevy del contenedor:
// docker compose exec jevi node dist/restore-routine.js 12
import { closeDb } from '../db/connection.js';
import { restoreRoutineProposal } from '../services/routines.js';

const FORCE_FLAG = '--force';
const USAGE_EXIT = 2;
const FAILED_EXIT = 1;
const RESTORED = 'restored';

const args = process.argv.slice(2);
const ids = args.filter((arg) => arg !== FORCE_FLAG);
const id = Number(ids[0]);
if (ids.length !== 1 || !Number.isSafeInteger(id) || id <= 0) {
  console.error(`uso: restore-routine <proposalId> [${FORCE_FLAG}]`);
  process.exit(USAGE_EXIT);
}
try {
  const result = await restoreRoutineProposal(id, { force: args.includes(FORCE_FLAG) });
  console.log(`restore-routine: ${result}`);
  if (result !== RESTORED) process.exitCode = FAILED_EXIT;
} finally {
  closeDb();
}
