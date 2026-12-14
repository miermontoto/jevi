// tendencia de peso: ewma con el tiempo (α 0,1 por día: un hueco de n días pesa como n pasos) y la pendiente de
// theil–sen de los pesos de los últimos 14 días. la tendencia guarda memoria de todo el historial: un solo peso de
// hevy la hace hevy_derived; la pendiente, solo los de su ventana
import { addDays, daysBetween } from '@jevi/contracts';
import { median, theilSen } from '../stats.js';
import type { WeightInput } from '../types.js';

export const EWMA_ALPHA = 0.1;
export const SLOPE_WINDOW_DAYS = 14;
// pesos mínimos, y que cubran al menos una semana (del primer al último día), para que la pendiente diga algo
export const SLOPE_MIN_POINTS = 4;
export const SLOPE_MIN_SPAN_DAYS = 6;
const DAYS_PER_WEEK = 7;
const PCT = 100;

export interface TrendPoint {
  date: string;
  kg: number;
  trendKg: number;
  // algún peso de hevy hasta aquí
  hevy_derived: boolean;
}

export const byDate = <T extends { date: string }>(items: readonly T[]): T[] => [...items].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

export function weightTrend(weights: readonly WeightInput[]): TrendPoint[] {
  const points: TrendPoint[] = [];
  byDate(weights).forEach((weight) => {
    const prev = points.at(-1);
    const alpha = prev ? 1 - (1 - EWMA_ALPHA) ** daysBetween(prev.date, weight.date) : 1;
    const trendKg = prev ? prev.trendKg + alpha * (weight.kg - prev.trendKg) : weight.kg;
    points.push({ date: weight.date, kg: weight.kg, trendKg, hevy_derived: weight.hevy_derived || (prev?.hevy_derived ?? false) });
  });
  return points;
}

// el último punto de la tendencia hasta `date`
export const trendAt = (trend: readonly TrendPoint[], date: string): TrendPoint | null => trend.filter((point) => point.date <= date).at(-1) ?? null;

export interface Slope {
  kgPerDay: number;
  // mediana de la ventana: la base del % por semana (sin la tendencia, que arrastraría todo el historial)
  medianKg: number;
  points: number;
  hevy_derived: boolean;
}

// pendiente (kg/día) de los pesos de los 14 días que acaban en `date`; null con pocos pesos o poco margen
export function weightSlope(weights: readonly WeightInput[], date: string): Slope | null {
  const from = addDays(date, 1 - SLOPE_WINDOW_DAYS);
  const window = weights.filter((weight) => weight.date >= from && weight.date <= date);
  if (window.length < SLOPE_MIN_POINTS) return null;
  const xs = window.map((weight) => daysBetween(from, weight.date));
  if (Math.max(...xs) - Math.min(...xs) < SLOPE_MIN_SPAN_DAYS) return null;
  const kgPerDay = theilSen(window.map((weight, i) => ({ x: xs[i]!, y: weight.kg })));
  return kgPerDay === null ? null : { kgPerDay, medianKg: median(window.map((weight) => weight.kg))!, points: window.length, hevy_derived: window.some((weight) => weight.hevy_derived) };
}

export const perWeek = (kgPerDay: number): number => kgPerDay * DAYS_PER_WEEK;
export const pctOf = (kg: number, of: number): number => (kg / of) * PCT;
