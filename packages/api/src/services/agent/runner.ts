// el host de runners de verdad: oauth-as para el daemon (dcr con la política 'runner', /authorize solo para el recurso
// del runner, el consent con la sesión de jevi y las pantallas de la spa) y createRunnerHost sobre las tablas rh_* en
// la misma conexión de better-sqlite3 (el claim emite el token per-run del mcp dentro de su transacción). se construyen
// al importar sin tocar la db ni el entorno: el origen y la sesión se leen en cada petición
import { getCookie } from 'hono/cookie';
import type { Context } from 'hono';
import { createOAuthAs, REDIRECT_POLICY, type ConsentPageView } from '@platform/oauth-as';
import { createRunnerHost, RUNNER_HOST_MOUNT } from '@platform/runner-host';
import { RUNNER_CONNECTED_FLAG, RUNNER_PAGE_PARAM, RUNNER_PAGES, type AgentRunKind } from '@jevi/contracts';
import { config } from '../../config.js';
import { getDb } from '../../db/connection.js';
import { oauthTables, rhTables } from '../../db/schema.js';
import { validateSession } from '../auth.js';
import { agentHostOptions } from './policy.js';
import type { AgentExt } from './host.js';
import type { AppEnv } from '../../app-env.js';
import { AGENT_DISCOVERY_FEATURES, AGENT_MCP, AGENT_RUN_RETENTION_MS, AGENT_RUN_TOKEN_TTL_MS, RUNNER_OAUTH, SESSION_COOKIE } from '../../constants.js';

/** lo que concede vincular un runner: solo eso (el consentimiento de ia va aparte y se mira en cada claim) */
export interface RunnerGrant {
  approvedAt: number;
}

/** origen público: el canónico si está configurado, si no el de la petición (loopback en las pruebas) */
export const publicBase = (c: Context<AppEnv>): string => config.publicOrigin ?? new URL(c.req.url).origin;

// las pantallas son de la spa: el consent lee su detalle (con csrf) por la api de oauth-as y decide por ella
const pagePath = (view: ConsentPageView): string => {
  if (view.kind === 'consent') return `${RUNNER_PAGES.consent}?${new URLSearchParams({ [RUNNER_PAGE_PARAM.request]: view.detail.request })}`;
  const query = new URLSearchParams({
    ...(view.code ? { [RUNNER_PAGE_PARAM.code]: view.code } : {}),
    ...(view.error ? { [RUNNER_PAGE_PARAM.error]: view.error } : {}),
    ...(view.connected ? { [RUNNER_PAGE_PARAM.connected]: RUNNER_CONNECTED_FLAG } : {}),
  });
  return `${RUNNER_PAGES.code}?${query}`;
};

export const runnerOAuth = createOAuthAs<RunnerGrant, AppEnv>({
  getDb,
  tables: oauthTables,
  baseUrl: publicBase,
  audiences: { [RUNNER_OAUTH.audience]: RUNNER_HOST_MOUNT, [AGENT_MCP.audience]: AGENT_MCP.path },
  authorizeAudiences: [RUNNER_OAUTH.audience],
  registration: { perIpPerHour: RUNNER_OAUTH.dcrPerIpPerHour, redirects: REDIRECT_POLICY.runner },
  consent: {
    // una sesión de solo lectura (el escaparate) no vincula: la pantalla la trata como sin sesión
    user: (c) => {
      const token = getCookie(c, SESSION_COOKIE);
      const session = token ? validateSession(token) : null;
      return session && !session.readonly ? { id: session.user.id, ...(session.user.email ? { label: session.user.email } : {}) } : null;
    },
    page: (c, view) => c.redirect(pagePath(view)),
    // un consent nuevo para un cliente ya vinculado (su client_id es público: va en la url de /authorize) desvincula su
    // máquina: revoca la cadena vieja y cancela sus runs, y el claim del code nuevo nace pending, con su aviso y contando
    // para el máximo. nunca hereda el «es mi ordenador» de otra cadena
    grant: (_c, { user, clientId }) => {
      runnerHost.machines
        .list(user.id)
        .filter((m) => m.clientId === clientId)
        .forEach((m) => runnerHost.machines.unpair(user.id, m.id));
      return { grant: { approvedAt: Date.now() } };
    },
  },
});

export const runnerHost = createRunnerHost<AgentRunKind, AgentExt, never, RunnerGrant, AppEnv>({
  getDb,
  tables: rhTables,
  tokens: runnerOAuth.tokens,
  runnerAudience: RUNNER_OAUTH.audience,
  ...agentHostOptions,
  features: AGENT_DISCOVERY_FEATURES,
  mcp: { serverName: AGENT_MCP.serverName, audience: AGENT_MCP.audience, url: (c) => `${publicBase(c)}${AGENT_MCP.path}`, scope: AGENT_MCP.scope, ttlMs: AGENT_RUN_TOKEN_TTL_MS },
  baseUrl: publicBase,
  retentionMs: AGENT_RUN_RETENTION_MS,
});
