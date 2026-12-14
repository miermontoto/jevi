// manifiesto de datasets (sources.json) y su descarga a una caché local verificada por sha256: lo ya descargado y
// correcto no se vuelve a pedir; un fichero distinto del fijado para el build
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Dataset } from './schema.js';

export interface SourceFile {
  name: string;
  url: string;
  sha256: string;
}

export interface SourceMeta {
  id: Dataset;
  name: string;
  publisher: string;
  version: string;
  homepage: string;
  licence: string;
  licenceUrl: string;
  citation: string;
  minFoods: number;
  files: SourceFile[];
}

// sin datos personales: identifica la herramienta, no a quien la ejecuta
const USER_AGENT = 'jevi-foods/1 (https://jevi.mier.info)';
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
// el balanceador de fdc.nal.usda.gov reparte entre servidores y alguno sirve un zip viejo e incompleto con la
// misma url: un sha256 distinto se reintenta antes de darlo por cambio de verdad
const DOWNLOAD_ATTEMPTS = 6;
const TMP_SUFFIX = '.part';

export const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

export const readManifest = (path: string): SourceMeta[] => (JSON.parse(readFileSync(path, 'utf8')) as { sources: SourceMeta[] }).sources;

/** bytes de `file` desde la caché o la red, siempre con el sha256 fijado */
export async function fetchSourceFile(source: SourceMeta, file: SourceFile, cacheDir: string): Promise<Buffer> {
  const path = join(cacheDir, `${source.id}-${file.name}`);
  if (existsSync(path)) {
    const cached = readFileSync(path);
    if (sha256(cached) === file.sha256) return cached;
  }
  let bytes: Buffer | null = null;
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS && !bytes; attempt += 1) {
    console.log(`descargando ${source.id}/${file.name} de ${file.url} (intento ${attempt})`);
    const res = await fetch(file.url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`${file.url} respondió ${res.status}`);
    const body = Buffer.from(await res.arrayBuffer());
    const actual = sha256(body);
    if (actual === file.sha256) bytes = body;
    else console.warn(`${source.id}/${file.name}: sha256 ${actual} (${body.length} bytes), se esperaba ${file.sha256}`);
  }
  if (!bytes) throw new Error(`${source.id}/${file.name}: ningún intento casa con el sha256 fijado. revisa el cambio antes de fijar el nuevo en sources.json`);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(`${path}${TMP_SUFFIX}`, bytes);
  renameSync(`${path}${TMP_SUFFIX}`, path);
  return bytes;
}
