// piezas comunes de los bundles: campos con id estable y hevy_derived, anclas de código, sellado (hevy_derived del
// bundle y hash de contenido) y nutritionOnly, la puerta legal: quita todo campo que salga de hevy antes de que
// llegue a una ia (los términos de hevy lo exigen sin su aprobación)
import { ANCHOR_SCORE, type Anchor, type AnchorDimension, type Field, type MetricBundle } from '@jevi/contracts';
import { canonicalJson, sha256Hex } from '../hash.js';

export const field = <T>(id: string, hevy: boolean, value: T): Field<T> => ({ id, hevy_derived: hevy, value });

// umbrales de la puntuación 5, 4, 3 y 2 (por debajo del último, 1)
export type Thresholds = readonly [number, number, number, number];

const scoreOf = (index: number): number => (index < 0 ? ANCHOR_SCORE.min : ANCHOR_SCORE.max - index);
export const scoreAtLeast = (value: number, thresholds: Thresholds): number => scoreOf(thresholds.findIndex((t) => value >= t));
export const scoreAtMost = (value: number, thresholds: Thresholds): number => scoreOf(thresholds.findIndex((t) => value <= t));

// el ancla hereda el hevy_derived de los campos de los que sale
export const anchor = (dimension: AnchorDimension, score: number, basis: readonly Field<unknown>[]): Field<Anchor> =>
  field(`anchor.${dimension}`, basis.some((f) => f.hevy_derived), { dimension, score, basis: basis.map((f) => f.id) });

type Draft<B extends MetricBundle> = Omit<B, 'hash' | 'hevy_derived'>;

const isObject = (node: unknown): node is Record<string, unknown> => typeof node === 'object' && node !== null;
// forma de campo (id y value); sin hevy_derived === false se trata como de hevy (falla cerrado)
const isField = (node: Record<string, unknown>): boolean => 'id' in node && 'value' in node;
const fromHevy = (node: unknown): boolean => isObject(node) && (node.hevy_derived === true || (isField(node) && node.hevy_derived !== false));

const anyHevy = (node: unknown): boolean =>
  Array.isArray(node) ? node.some(anyHevy) : isObject(node) ? fromHevy(node) || Object.values(node).some(anyHevy) : false;

// hevy_derived del bundle (algún campo lo es) y el hash del resto
export function seal<B extends MetricBundle>(draft: Draft<B>): B {
  const body = { ...draft, hevy_derived: anyHevy(draft.fields) };
  return { ...body, hash: sha256Hex(canonicalJson(body)) } as B;
}

export function verifyHash(bundle: MetricBundle): boolean {
  const { hash, ...body } = bundle;
  return sha256Hex(canonicalJson(body)) === hash;
}

const strip = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.filter((item) => !fromHevy(item)).map(strip);
  if (!isObject(node)) return node;
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, fromHevy(value) ? null : strip(value)]));
};

// el bundle sin nada derivado de hevy: los campos sueltos quedan en null, las listas sin esos elementos, y el hash
// se recalcula. lo que llega a una ia sin la aprobación de hevy pasa por aquí
export function nutritionOnly<B extends MetricBundle>(bundle: B): B {
  const { hash: _hash, hevy_derived: _hevy, ...draft } = bundle;
  return seal<B>({ ...draft, fields: strip(bundle.fields) } as unknown as Draft<B>);
}
