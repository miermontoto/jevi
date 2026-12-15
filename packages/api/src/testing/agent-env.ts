// entorno de los tests de agentes: el de comida (db temporal con su MEDIA_DIR, foods.sqlite de juguete, off falso) más
// el host de runners falso de @platform/runner-host con la política, los prompts y los ganchos de jevi instalados (el
// de verdad, por http, en testing/runner-daemon.ts) y atajos para conducir un daemon: vincular y confirmar, reclamar,
// llamar tools con su token y guardar la foto de una estimación en el almacén de verdad
import assert from 'node:assert/strict';
import { createFakeHost, type FakeAnnounce, type FakeDaemon } from '@platform/runner-host/testing';
import { V0_BACKEND, type RunV0 } from '@platform/runner-protocol';
import { AI_PROCESSING_CONSENT, CONSENT_VERSIONS, SUBSCRIPTION_AUTH_METHOD, type AgentRunKind } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { hevyConnection } from '../db/schema.js';
import { grantConsent } from '../queries/consents.js';
import { agentHost, installAgentHost, type AgentExt, type AgentHost, type AgentPrincipal } from '../services/agent/host.js';
import { mealPhotos, prepareMealPhoto } from '../services/agent/photos.js';
import { agentHostOptions } from '../services/agent/policy.js';
import { agentToolRegistry } from '../mcp/registry.js';
import { AGENT_DISCOVERY_FEATURES, AGENT_MCP, RUNNER_VERSION } from '../constants.js';
import { nutritionTestEnv, TEST_ORIGIN } from './nutrition-env.js';

// un png de 1×1 válido (prepareImage lo acepta): su adjunto se llama photo-1.png
export const PHOTO = {
  bytes: new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')),
  mimeType: 'image/png',
  name: 'photo-1.png',
} as const;
export const SUBSCRIPTION: FakeAnnounce = { version: RUNNER_VERSION, features: [...AGENT_DISCOVERY_FEATURES], backend: { id: V0_BACKEND.claudeCode, info: { auth_method: SUBSCRIPTION_AUTH_METHOD } } };

/** el host falso con lo de jevi, instalado; restore vuelve a poner el de verdad que instaló app.ts */
export function installFakeAgentHost() {
  const host = createFakeHost<AgentRunKind, AgentExt>({
    ...agentHostOptions,
    mcp: { serverName: AGENT_MCP.serverName, url: `${TEST_ORIGIN}${AGENT_MCP.path}`, scope: AGENT_MCP.scope },
    defaults: { run: () => ({ subjectKind: null, subjectId: null, hevyDerived: false }), runner: () => ({}) },
  });
  const real: AgentHost | null = agentHost();
  installAgentHost(host);
  return { host, real, restore: () => installAgentHost(real) };
}

export function agentTestEnv(prefix: string) {
  const env = nutritionTestEnv(prefix);
  const { host, real, restore } = installFakeAgentHost();
  return {
    ...env,
    host,
    real,
    cleanup: () => {
      restore();
      env.cleanup();
    },
  };
}

/** la foto de la estimación, preparada y guardada como la subida */
export const savePhoto = (userId: number, estimateId: number): Promise<void> => mealPhotos().save(userId, estimateId, prepareMealPhoto(PHOTO.bytes));

export type AgentTestHost = ReturnType<typeof agentTestEnv>['host'];

export const grantAiConsent = (userId: number): void => {
  grantConsent(userId, { kind: AI_PROCESSING_CONSENT, version: CONSENT_VERSIONS[AI_PROCESSING_CONSENT], textSha256: 'b'.repeat(64) });
};

/** una conexión de hevy sin tokens de verdad (las tools solo miran su estado) */
export const connectHevyRow = (userId: number, status: 'active' | 'broken' = 'active'): void => {
  const now = new Date();
  getDb()
    .insert(hevyConnection)
    .values({ userId, hevyUserId: `hevy-${userId}`, accessEnc: 'x', refreshEnc: 'x', expiresAt: now, scopes: '', status, connectedAt: now })
    .onConflictDoUpdate({ target: hevyConnection.userId, set: { status } })
    .run();
};

/** un daemon vinculado, confirmado («es mi ordenador») y con su anuncio hecho */
export async function confirmedDaemon(host: AgentTestHost, userId: number, announce: FakeAnnounce = SUBSCRIPTION): Promise<FakeDaemon<AgentExt>> {
  const daemon = host.pair(userId, { label: 'portatil' });
  host.machines.confirm(userId, daemon.machine.id);
  await daemon.claim(announce);
  return daemon;
}

export interface Claimed {
  run: RunV0;
  token: string;
  principal: AgentPrincipal;
}

/** reclama el siguiente run; falla si no hay */
export async function claim(host: AgentTestHost, daemon: FakeDaemon<AgentExt>): Promise<Claimed> {
  const { run } = await daemon.claim();
  assert.ok(run, 'hay un run que reclamar');
  const token = run.mcpServers[0]!.token;
  const principal = host.principal(token);
  assert.ok(principal, 'el token del claim resuelve');
  return { run, token, principal: principal as AgentPrincipal };
}

/** una tool por el registro con el principal vivo del token (como el endpoint mcp); el json del resultado o su error */
export async function callTool(host: AgentTestHost, token: string, name: string, args: unknown = {}): Promise<{ ok: true; data: any } | { ok: false; text: string }> {
  const principal = host.principal(token) as AgentPrincipal | null;
  if (!principal) return { ok: false, text: 'token revocado' };
  const result = await agentToolRegistry.call(principal, name, args);
  const text = result.content.map((block) => ('text' in block ? block.text : '')).join('');
  return result.isError ? { ok: false, text } : { ok: true, data: text ? JSON.parse(text) : null };
}

export const toolNames = (host: AgentTestHost, token: string): string[] => {
  const principal = host.principal(token) as AgentPrincipal | null;
  return principal ? agentToolRegistry.list(principal).map((tool) => tool.name) : [];
};
