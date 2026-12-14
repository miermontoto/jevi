// el borde de los runners: oauth-as en la raíz (/oauth/*, sus .well-known), el cable v0 bajo /api/runner (pre-auth: su
// bearer es la credencial; el tope de cuerpo lo pone tras él), el discovery de agent-runner y el mcp de los agentes.
// todo en el mismo origen, como exige el daemon. el recurso del mcp lo anuncia oauth-as (wellKnown) sin servidor de
// autorización: su token solo sale de un claim, nunca de un flujo oauth
import { Hono } from 'hono';
import { RUNNER_HOST_MOUNT } from '@platform/runner-host';
import { runnerHost, runnerOAuth } from '../services/agent/runner.js';
import { agentMcp } from '../mcp/endpoint.js';
import type { AppEnv } from '../app-env.js';
import { AGENT_MCP, AGENT_RUNNER_WELL_KNOWN_PATH } from '../constants.js';

const runner = new Hono<AppEnv>();
runner.route('/', runnerOAuth.router);
runner.route('/', runnerOAuth.wellKnown);
runner.route(RUNNER_HOST_MOUNT, runnerHost.router);
runner.get(AGENT_RUNNER_WELL_KNOWN_PATH, (c) => c.json(runnerHost.discovery(c)));
runner.route(AGENT_MCP.path, agentMcp.router);

export default runner;
