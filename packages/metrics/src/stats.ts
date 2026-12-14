// estadística mínima del motor: mediana, theil–sen, media, límites y redondeo
export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export const round = (value: number, digits = 0): number => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

export const sum = (values: readonly number[]): number => values.reduce((acc, value) => acc + value, 0);

export const mean = (values: readonly number[]): number | null => (values.length ? sum(values) / values.length : null);

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface Point {
  x: number;
  y: number;
}

// pendiente de theil–sen: mediana de las pendientes entre cada par con x distinta (robusta a valores atípicos)
export function theilSen(points: readonly Point[]): number | null {
  const slopes = points.flatMap((a, i) => points.slice(i + 1).flatMap((b) => (b.x === a.x ? [] : [(b.y - a.y) / (b.x - a.x)])));
  return median(slopes);
}
