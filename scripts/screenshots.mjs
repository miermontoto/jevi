// capturas del escaparate a tamaño de móvil, contra una instancia local con DEMO_ENABLED=1 y la cuenta sembrada por
// seed-demo: la banda del tdee (/reviews), el entreno (/training) y la propuesta de comida (/food: sin estimaciones de
// ia en la cuenta solo sale el día). usa el chrome-headless-shell de playwright (si falta: pnpm exec playwright-core
// install --only-shell chromium). uso: pnpm screenshots <baseUrl> [outDir] [en|es]
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const DEFAULT_OUT = 'data/screenshots';
const DEFAULT_LOCALE = 'en';
const LOCALE_KEY = 'PARAGLIDE_LOCALE';
const DEMO_SESSION_PATH = '/api/demo/session';
const READY = 'main.view h1';
const DAYS_PER_WEEK = 7;
const USAGE_EXIT = 2;

const [base, out = DEFAULT_OUT, locale = DEFAULT_LOCALE] = process.argv.slice(2);
if (!base) {
  console.error('uso: pnpm screenshots <baseUrl> [outDir] [en|es]');
  process.exit(USAGE_EXIT);
}

// el lunes de la última semana cerrada: la de hoy puede llevar un solo día
const monday = new Date();
monday.setDate(monday.getDate() - ((monday.getDay() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK) - DAYS_PER_WEEK);
const week = [monday.getFullYear(), monday.getMonth() + 1, monday.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
// focus: lo que se centra en la pantalla (la tarjeta del gasto, tercera de /reviews tras objetivo y peso)
const SHOTS = [
  { name: 'tdee-band', path: `/reviews?week=${week}`, focus: 'main.view section.card >> nth=2' },
  { name: 'training', path: `/training?week=${week}` },
  { name: 'meal-proposal', path: '/food' },
];

const dir = resolve(out);
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ ...PHONE, baseURL: base, locale });
  await context.addInitScript(([key, value]) => localStorage.setItem(key, value), [LOCALE_KEY, locale]);
  const page = await context.newPage();
  await page.goto('/login');
  const status = await page.evaluate((path) => fetch(path, { method: 'POST' }).then((res) => res.status), DEMO_SESSION_PATH);
  if (status >= 300) throw new Error(`la demo no se abrió (${status}): ¿DEMO_ENABLED=1 y seed-demo --apply?`);
  for (const shot of SHOTS) {
    await page.goto(shot.path, { waitUntil: 'networkidle' });
    await page.waitForSelector(READY);
    if (shot.focus) await page.locator(shot.focus).evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const file = resolve(dir, `${shot.name}-${locale}.png`);
    await page.screenshot({ path: file });
    console.log(file);
  }
} finally {
  await browser.close();
}
