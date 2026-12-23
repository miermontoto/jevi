// fechas locales (yyyy-mm-dd) en la zona del titular: el día de una comida o un peso y el lunes de su semana iso
const LOCAL_DATE_LOCALE = 'en-CA';
const DAYS_PER_WEEK = 7;
const MS_PER_DAY = 86_400_000;
const ISO_DATE_LENGTH = 10;
export const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// crear un formateador cuesta mucho más que usarlo, y el historial formatea cientos de fechas: uno por zona
const formatters = new Map<string, Intl.DateTimeFormat>();
const formatterOf = (timeZone: string): Intl.DateTimeFormat => {
  const known = formatters.get(timeZone);
  if (known) return known;
  const created = new Intl.DateTimeFormat(LOCAL_DATE_LOCALE, { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  formatters.set(timeZone, created);
  return created;
};
export const localDate = (ms: number, timeZone: string): string => formatterOf(timeZone).format(ms);

// yyyy-mm-dd de un día que existe (no 2026-02-30)
export const isLocalDate = (value: string): boolean => {
  const ms = Date.parse(`${value}T00:00:00Z`);
  return LOCAL_DATE_RE.test(value) && Number.isFinite(ms) && new Date(ms).toISOString().slice(0, ISO_DATE_LENGTH) === value;
};

// la fecha `days` días después (o antes, con negativos)
export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, ISO_DATE_LENGTH);

// lunes de la semana iso de una fecha local
export const weekStartOf = (date: string): string => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK));

// días de `from` a `to` (negativo si `to` va antes)
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MS_PER_DAY);

// lunes (yyyy-mm-dd) de la semana iso de un instante en una zona horaria
export const isoWeekStart = (ms: number, timeZone: string): string => weekStartOf(localDate(ms, timeZone));
