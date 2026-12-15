// operador: delete-account <userId> [--apply] borra la cuenta entera de un titular por deleteAccount, como si la
// borrara él (p. ej. tras saber que es menor de 16 años). sin --apply es una simulación que solo dice de quién es
// (el procedimiento, en CLAUDE.md): docker compose exec jevi node dist/delete-account.js <userId> [--apply]
import { closeDb } from '../db/connection.js';
import { getUser } from '../queries/users.js';
import { deleteAccount } from '../services/account.js';

const APPLY_FLAG = '--apply';
const USAGE_EXIT = 2;
const FAILED_EXIT = 1;
const TAG = 'delete-account:';
const USER_ID_RE = /^[1-9]\d*$/;

const args = process.argv.slice(2);
const apply = args.includes(APPLY_FLAG);
const ids = args.filter((arg) => arg !== APPLY_FLAG);
if (ids.length !== 1 || !USER_ID_RE.test(ids[0]!)) {
  console.error(`uso: delete-account <userId> [${APPLY_FLAG}]`);
  process.exit(USAGE_EXIT);
}

const userId = Number(ids[0]);
try {
  const user = getUser(userId);
  if (!user) {
    console.error(`${TAG} no hay titular ${userId}; no se cambia nada`);
    process.exitCode = FAILED_EXIT;
  } else if (!apply) {
    console.log(`${TAG} titular ${userId} (${user.email ?? 'sin correo'}, alta ${user.createdAt.toISOString()})`);
    console.log(`${TAG} simulación: no se ha borrado nada; repítelo con ${APPLY_FLAG}`);
  } else {
    await deleteAccount(userId);
    console.log(`${TAG} cuenta ${userId} borrada y apuntada en el ledger`);
  }
} catch (err) {
  console.error(`${TAG} ${(err as Error).message}`);
  process.exitCode = FAILED_EXIT;
} finally {
  closeDb();
}
