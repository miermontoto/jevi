// entorno de los tests de agentes: el de comida (db temporal, foods.sqlite de juguete, off falso) más el host de
// runners falso de @platform/runner-host con la política, los prompts y los ganchos de jevi instalados, un almacén de
// fotos en memoria y atajos para conducir un daemon: vincular y confirmar, reclamar y llamar tools con su token
import assert from 'node:assert/strict';
import { createFakeHost, type FakeAnnounce, type FakeDaemon } from '@platform/runner-host/testing';
import { V0_BACKEND, type RunV0 } from '@platform/runner-protocol';
import { AI_PROCESSING_CONSENT, CONSENT_VERSION, SUBSCRIPTION_AUTH_METHOD, type AgentRunKind } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { hevyConnection } from '../db/schema.js';
import { grantConsent } from '../queries/consents.js';
import { installAgentHost, installMealPhotoStore, type AgentExt, type AgentPrincipal } from '../services/agent/host.js';
import { agentHostOptions } from '../services/agent/policy.js';
import { agentToolRegistry } from '../mcp/registry.js';
import { AGENT_DISCOVERY_FEATURES, AGENT_MCP } from '../constants.js';
import { nutritionTestEnv, TEST_ORIGIN } from './nutrition-env.js';

export const PHOTO = { name: 'meal.jpg', mimeType: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) } as const;
export const SUBSCRIPTION: FakeAnnounce = { version: '0.50.0', features: [...AGENT_DISCOVERY_FEATURES], backend: { id: V0_BACKEND.claudeCode, info: { auth_method: SUBSCRIPTION_AUTH_METHOD } } };

export function agentTestEnv(prefix: string) {
  const env = nutritionTestEnv(prefix);
  const host = createFakeHost<AgentRunKind, AgentExt>({
    ...agentHostOptions,
    mcp: { serverName: AGENT_MCP.serverName, url: `${TEST_ORIGIN}${AGENT_MCP.path}`, scope: AGENT_MCP.scope },
    defaults: { run: () => ({ subjectKind: null, subjectId: null, hevyDerived: false }), runner: () => ({}) },
  });
  installAgentHost(host);
  // la foto de cada estimación marcada con photos.add(id)
  const photos = new Set<number>();
  installMealPhotoStore({
    attachments: (_userId, estimateId) => (photos.has(estimateId) ? [{ n: 1, name: PHOTO.name, size: PHOTO.bytes.byteLength, sha256: 'f'.repeat(64), mimeType: PHOTO.mimeType }] : []),
    open: (_userId, estimateId, n) => (photos.has(estimateId) && n === 1 ? { bytes: PHOTO.bytes, mimeType: PHOTO.mimeType } : null),
  });
  return {
    ...env,
    host,
    photos,
    cleanup: () => {
      installAgentHost(null);
      installMealPhotoStore(null);
      env.cleanup();
    },
  };
}

export type AgentTestHost = ReturnType<typeof agentTestEnv>['host'];

export const grantAiConsent = (userId: number): void => {
  grantConsent(userId, { kind: AI_PROCESSING_CONSENT, version: CONSENT_VERSION, textSha256: 'b'.repeat(64) });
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
