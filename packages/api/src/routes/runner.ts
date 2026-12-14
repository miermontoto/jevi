// el borde de los runners: oauth-as en la raíz (/oauth/*, sus .well-known), el cable v0 bajo /api/runner (pre-auth: su
// bearer es la credencial; el tope de cuerpo lo pone tras él), el discovery de agent-runner y el mcp de los agentes.
// todo en el mismo origen, como exige el daemon. el mcp anuncia su recurso sin servidor de autorización: su token solo
// sale de un claim (oauth-as no lo acuña por /authorize), nunca de un flujo oauth
import { Hono } from 'hono';
import { WELL_KNOWN_PATH } from '@platform/oauth-as';
import { RUNNER_HOST_MOUNT } from '@platform/runner-host';
import { publicBase, runnerHost, runnerOAuth } from '../services/agent/runner.js';
import { agentMcp } from '../mcp/endpoint.js';
import type { AppEnv } from '../app-env.js';
import { AGENT_MCP, AGENT_RUNNER_WELL_KNOWN_PATH } from '../constants.js';

const runner = new Hono<AppEnv>();
runner.route('/', runnerOAuth.router);
runner.route('/', runnerOAuth.wellKnown);
runner.route(RUNNER_HOST_MOUNT, runnerHost.router);
runner.get(AGENT_RUNNER_WELL_KNOWN_PATH, (c) => c.json(runnerHost.discovery(c)));
runner.get(`${WELL_KNOWN_PATH.protectedResource}${AGENT_MCP.path}`, (c) => c.json({ resource: `${publicBase(c)}${AGENT_MCP.path}`, bearer_methods_supported: ['header'] }));
runner.route(AGENT_MCP.path, agentMcp.router);

export default runner;
