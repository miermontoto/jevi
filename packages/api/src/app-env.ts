// entorno hono de la api: el gate de sesión (app.ts) hidrata el titular y si la sesión es de solo lectura.
// solo existen detrás del gate: las rutas pre-auth no los leen
import type { PublicUser } from '@jevi/contracts';

export interface AppEnv {
  Variables: {
    user: PublicUser;
    readonly: boolean;
  };
}
