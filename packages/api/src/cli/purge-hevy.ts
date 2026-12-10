// operador: purge-hevy --all borra toda fila sacada de hevy de todos los titulares (conexiones y tokens incluidos)
// y lo apunta en el ledger de borrados, para cuando hevy retira el acceso de la app. usa DATABASE_PATH (el
// contenedor la fija) o ./data/jevi.db desde el cwd: docker compose exec jevi node dist/purge-hevy.js --all
import { closeDb } from '../db/connection.js';
import { purgeAllHevyData } from '../queries/hevy.js';

const ALL_FLAG = '--all';
const USAGE_EXIT = 2;

if (!process.argv.includes(ALL_FLAG)) {
  console.error(`uso: purge-hevy ${ALL_FLAG}`);
  process.exit(USAGE_EXIT);
}
try {
  console.log(`purge-hevy: ${purgeAllHevyData()} filas de hevy borradas`);
} finally {
  closeDb();
}
