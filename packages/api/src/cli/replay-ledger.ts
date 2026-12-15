// operador: replay-ledger --from <db> [--from <db>…] re-aplica sobre la base restaurada (DATABASE_PATH) los borrados de
// los ledgers de otras bases que ella no tiene: la de antes de restaurar y cualquier backup más nuevo ya descifrado
// (solo se leen). con el servicio parado, antes de arrancarlo (el procedimiento entero, en CLAUDE.md):
// docker compose run --rm --no-deps jevi node dist/replay-ledger.js --from /app/data/jevi.pre-restore.db
import { closeDb } from '../db/connection.js';
import { readLedgerFile } from '../queries/ledger.js';
import { replayLedger } from '../services/ledger.js';

const FROM_FLAG = '--from';
const USAGE_EXIT = 2;

const args = process.argv.slice(2);
const sources = args.flatMap((arg, i) => (arg === FROM_FLAG && args[i + 1] ? [args[i + 1]!] : []));
if (!sources.length || sources.length * 2 !== args.length) {
  console.error(`uso: replay-ledger ${FROM_FLAG} <db> [${FROM_FLAG} <db>…]`);
  process.exit(USAGE_EXIT);
}
try {
  const { applied, known } = await replayLedger(sources.map(readLedgerFile));
  console.log(`replay-ledger: ${applied} borrados re-aplicados, ${known} ya estaban`);
} finally {
  closeDb();
}
