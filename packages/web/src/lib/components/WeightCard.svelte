<script lang="ts">
  // el peso: la tendencia y su ritmo, la línea de los últimos meses, el de hoy a mano (con grasa opcional) y el
  // historial con su origen; el manual manda sobre hevy ese día y solo él se quita (entonces vuelve a contar el de hevy)
  import { invalidate } from '$app/navigation';
  import Plus from '@lucide/svelte/icons/plus';
  import { MANUAL_WEIGHT_SOURCE, WEIGHT_LIMITS, type WeightEntryView, type WeightSlope, type WeightTrend } from '@jevi/contracts';
  import TrendLine from '$lib/components/charts/TrendLine.svelte';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { getLocale } from '$lib/i18n';
  import { signed } from '$lib/metrics';
  import { DAY_DEPENDENCY } from '$lib/paths';
  import { decimal, parseAmount, today, WEIGHT_SOURCE_LABELS } from '$lib/nutrition';

  let { entries, trend, slope, readonly }: { entries: WeightEntryView[]; trend: WeightTrend | null; slope: WeightSlope | null; readonly: boolean } = $props();

  const MIN_POINTS = 2;
  const rowFormat = new Intl.DateTimeFormat(getLocale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const axisFormat = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const midnight = (date: string) => Date.parse(`${date}T00:00:00Z`);

  const history = $derived([...entries].reverse());
  const points = $derived(entries.map((entry) => ({ date: entry.date, value: entry.kg })));
  const todays = $derived(entries.find((entry) => entry.date === today() && entry.source === MANUAL_WEIGHT_SOURCE));
  const current = $derived(trend?.trendKg ?? entries.at(-1)?.kg ?? null);
  let logging = $state(false);
  let kg = $state('');
  let fat = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function run(what: string, task: () => Promise<void>) {
    busy = true;
    error = null;
    try {
      await task();
      await invalidate(DAY_DEPENDENCY);
    } catch (err) {
      console.error(`[weight] ${what} fallido:`, err);
      error = m.error_generic();
    } finally {
      busy = false;
    }
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    const value = parseAmount(kg);
    if (value === null || value < WEIGHT_LIMITS.minKg || value > WEIGHT_LIMITS.maxKg) {
      error = m.weight_invalid({ min: WEIGHT_LIMITS.minKg, max: WEIGHT_LIMITS.maxKg });
      return;
    }
    void run('guardado', async () => {
      await api.setWeight(today(), { kg: value, fatPct: parseAmount(fat) });
      kg = '';
      fat = '';
      logging = false;
    });
  }
</script>

<section class="card">
  <div class="card-head">
    <h2>{m.weight_title()}</h2>
    {#if !readonly && !logging}
      <button type="button" class="button secondary" onclick={() => (logging = true)}>{#if !todays}<Plus size={18} aria-hidden="true" />{/if}{todays ? m.weight_edit_today() : m.weight_log_today()}</button>
    {/if}
  </div>

  {#if logging}
    <form class="entry" onsubmit={save}>
      <label><span>{m.weight_kg()}</span><input type="text" inputmode="decimal" autocomplete="off" placeholder={current === null ? '' : decimal(todays?.kg ?? current)} bind:value={kg} /></label>
      <label><span>{m.weight_fat()}</span><input type="text" inputmode="decimal" autocomplete="off" bind:value={fat} /></label>
      <div class="actions">
        <button class="button" type="submit" disabled={busy || !kg.trim()}>{m.action_save()}</button>
        <button type="button" class="button secondary" onclick={() => (logging = false)}>{m.action_cancel()}</button>
      </div>
    </form>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if current !== null}
    <p class="now">
      <strong class="num big">{decimal(current)}</strong> <span class="muted">kg</span>
      <span class="muted small rate">{slope ? m.reviews_slope({ kg: signed(slope.kgPerWeek), pct: signed(slope.pctPerWeek) }) : m.reviews_slope_none()}</span>
    </p>
    {#if points.length >= MIN_POINTS}
      <TrendLine {points} label={m.weight_title()} format={decimal} formatDate={(date) => axisFormat.format(midnight(date))} />
    {/if}
    <details>
      <summary>{m.weight_history()}</summary>
      <ul>
        {#each history as entry (entry.date)}
          <li>
            <span class="muted">{rowFormat.format(midnight(entry.date))}</span>
            <span class="value">
              <strong>{m.weight_value({ kg: decimal(entry.kg) })}</strong>
              {#if entry.fatPct !== null}<span class="muted small">{m.weight_fat_value({ pct: decimal(entry.fatPct) })}</span>{/if}
            </span>
            {#if entry.source !== MANUAL_WEIGHT_SOURCE}
              <span class="badge neutral">{WEIGHT_SOURCE_LABELS[entry.source]()}</span>
            {:else if !readonly}
              <button type="button" class="link" disabled={busy} onclick={() => run('borrado', () => api.removeWeight(entry.date))}>{m.action_remove()}</button>
            {/if}
          </li>
        {/each}
      </ul>
    </details>
  {:else}
    <p class="muted">{m.weight_empty()}</p>
  {/if}
</section>

<style>
  .entry {
    display: grid;
    grid-template-columns: 1fr 1fr;
    align-items: end;
    gap: var(--sp-3);
  }
  .actions {
    display: flex;
    grid-column: 1 / -1;
    gap: var(--sp-2);
  }
  label {
    display: grid;
    gap: var(--sp-1);
    font-size: 0.9rem;
  }
  .now {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sp-1);
  }
  .rate {
    flex: 1;
    text-align: right;
  }
  summary {
    color: var(--accent);
    font-weight: 500;
    cursor: pointer;
  }
  ul {
    display: grid;
    gap: var(--sp-3);
    max-height: 320px;
    margin: 0;
    padding: var(--sp-4) 0 0;
    overflow-y: auto;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: 7em 1fr auto;
    align-items: baseline;
    gap: var(--sp-3);
    font-variant-numeric: tabular-nums;
  }
  .value {
    display: grid;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    font-size: 0.875rem;
    cursor: pointer;
  }
</style>
