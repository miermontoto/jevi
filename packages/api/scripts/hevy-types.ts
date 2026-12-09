// regenera los tipos de la api de hevy (openapi-typescript) desde su spec publicada y anota el sha256 y el etag con
// los que el trabajo semanal de deriva la compara. uso: pnpm --filter @jevi/api hevy:types [copia local de la spec]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEVY_SPEC_URL } from '../src/constants.js';

const GENERATOR = 'openapi-typescript@7.13.0';
const OUT_DIR = fileURLToPath(new URL('../src/services/hevy/', import.meta.url));
const TYPES_FILE = join(OUT_DIR, 'openapi.d.ts');
const META_FILE = join(OUT_DIR, 'openapi.meta.json');

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

// la spec trae `required: true` dentro de un schema (oas 3.0 pide una lista) y el generador revienta con eso
const sanitize = (node: Json): Json => {
  if (Array.isArray(node)) return node.map(sanitize);
  if (node === null || typeof node !== 'object') return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key, value]) => !(key === 'required' && 'properties' in node && !Array.isArray(value)))
      .map(([key, value]) => [key, sanitize(value)]),
  );
};

const local = process.argv[2];
const res = local ? null : await fetch(HEVY_SPEC_URL);
if (res && !res.ok) throw new Error(`spec de hevy: http ${res.status}`);
const raw = local ? readFileSync(local) : Buffer.from(await res!.arrayBuffer());

const dir = mkdtempSync(join(tmpdir(), 'hevy-spec-'));
try {
  const input = join(dir, 'openapi.json');
  writeFileSync(input, JSON.stringify(sanitize(JSON.parse(raw.toString('utf8')) as Json)));
  execFileSync('pnpm', ['dlx', GENERATOR, input, '-o', TYPES_FILE], { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const meta = { url: HEVY_SPEC_URL, sha256: createHash('sha256').update(raw).digest('hex'), etag: res?.headers.get('etag') ?? null };
writeFileSync(META_FILE, `${JSON.stringify(meta, null, 2)}\n`);
console.log(`tipos de hevy regenerados (sha256 ${meta.sha256})`);
