// trinquete de capas e imports (copiado de duckhunt): el grafo estático de imports que se ejecutan al cargar (src/
// sin tests, sin `import type` ni import() dinámico) respeta db ← queries ← services ← routes/mcp/jobs/cli y no tiene
// ciclos, salvo lo fijado abajo con su porqué. solo encoge: una entrada que ya no se da también falla, para que se
// quite. un ciclo estático es un TDZ en potencia: un `export const` de un módulo del ciclo que otro lee al cargarse
// revienta el arranque según el orden de carga.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const SRC = dirname(fileURLToPath(import.meta.url));

// rango de cada capa (su primer directorio bajo src/): una capa no importa otra de rango mayor. routes, mcp, jobs
// y cli son el borde; lo que vive en la raíz (constants, config, app, entry points, hojas puras) no es de ninguna.
const LAYER_RANK: Readonly<Record<string, number>> = { db: 0, queries: 1, services: 2, routes: 3, mcp: 3, jobs: 3, cli: 3 };

// imports hacia arriba tolerados ('desde → hacia', rutas relativas a src/), cada uno con su porqué.
const LAYER_BASELINE: Readonly<Record<string, string>> = {};

// ciclos de imports tolerados (sus miembros, ordenados), cada uno con su porqué.
const CYCLE_BASELINE: ReadonlyArray<{ members: readonly string[]; reason: string }> = [];

const IMPORT_RE = /^[ \t]*import\s+(type\s+)?([\w$*{},\s]+?)\s+from\s+['"]([^'"]+)['"]/gm;
const EXPORT_FROM_RE = /^[ \t]*export\s+(type\s+)?(\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/gm;
const SIDE_EFFECT_RE = /^[ \t]*import\s+['"]([^'"]+)['"]/gm;

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? sources(join(dir, d.name)) : d.name.endsWith('.ts') && !d.name.endsWith('.test.ts') && !d.name.endsWith('.d.ts') ? [join(dir, d.name)] : [],
  );

// `{ type A, type B }`: todo tipos, el compilador borra el import.
const onlyTypes = (clause: string): boolean => {
  const names = clause.match(/^\{([^}]*)\}$/)?.[1]?.split(',').map((n) => n.trim()).filter(Boolean) ?? [];
  return names.length > 0 && names.every((n) => n.startsWith('type '));
};

// el fichero de src/ al que apunta un import relativo (`.js` → `.ts`, o su index.ts); null si es de un paquete.
const resolveImport = (file: string, spec: string): string | null => {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(file), spec);
  return [base.replace(/\.js$/, '.ts'), `${base}.ts`, join(base, 'index.ts')].find((f) => existsSync(f) && !f.endsWith('.test.ts')) ?? null;
};

// imports que se ejecutan al cargar cada módulo, como rutas relativas a src/.
function runtimeGraph(): Map<string, string[]> {
  return new Map(
    sources(SRC).map((file) => {
      const text = readFileSync(file, 'utf8');
      const specs = [
        ...[...text.matchAll(IMPORT_RE), ...text.matchAll(EXPORT_FROM_RE)].filter((m) => !m[1] && !onlyTypes(m[2]!.trim())).map((m) => m[3]!),
        ...[...text.matchAll(SIDE_EFFECT_RE)].map((m) => m[1]!),
      ];
      const deps = specs.map((s) => resolveImport(file, s)).filter((d): d is string => d !== null);
      return [relative(SRC, file), [...new Set(deps.map((d) => relative(SRC, d)))]];
    }),
  );
}

const layerOf = (file: string): number | undefined => (file.includes('/') ? LAYER_RANK[file.split('/')[0]!] : undefined);

// componentes fuertemente conexos de más de un módulo (tarjan).
function cycles(graph: Map<string, string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const found: string[][] = [];
  const visit = (v: string): void => {
    index.set(v, index.size);
    low.set(v, index.get(v)!);
    stack.push(v);
    onStack.add(v);
    (graph.get(v) ?? []).forEach((w) => {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    });
    if (low.get(v) !== index.get(v)) return;
    const component: string[] = [];
    let w: string;
    do {
      w = stack.pop()!;
      onStack.delete(w);
      component.push(w);
    } while (w !== v);
    if (component.length > 1 || (graph.get(v) ?? []).includes(v)) found.push(component.sort());
  };
  [...graph.keys()].forEach((v) => {
    if (!index.has(v)) visit(v);
  });
  return found;
}

const graph = runtimeGraph();

test('ninguna capa importa una de arriba fuera de LAYER_BASELINE, y el baseline se poda', () => {
  const upward = [...graph]
    .flatMap(([from, deps]) => deps.filter((to) => (layerOf(from) ?? Infinity) < (layerOf(to) ?? -Infinity)).map((to) => `${from} → ${to}`))
    .sort();
  assert.deepEqual(upward, Object.keys(LAYER_BASELINE).sort(), 'import hacia arriba: mueve la pieza a su capa (o a una hoja) o fíjalo en LAYER_BASELINE con su porqué');
});

test('no hay ciclos de imports fuera de CYCLE_BASELINE, y el baseline se poda', () => {
  const found = cycles(graph).map((c) => c.join(' ↔ ')).sort();
  const expected = CYCLE_BASELINE.map((c) => [...c.members].sort().join(' ↔ ')).sort();
  assert.deepEqual(found, expected, 'ciclo de imports: corta una arista (una hoja, un puerto instalado o el módulo concreto en vez de la fachada)');
});
