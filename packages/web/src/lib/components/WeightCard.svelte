<script lang="ts">
  // peso de hoy a mano (con grasa opcional) y los últimos días con su origen; el manual manda sobre hevy ese día y
  // solo él se quita (entonces vuelve a contar el de hevy)
  import { invalidate } from '$app/navigation';
  import { MANUAL_WEIGHT_SOURCE, WEIGHT_LIMITS, type WeightEntryView } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { getLocale } from '$lib/i18n';
  import { DAY_DEPENDENCY } from '$lib/paths';
  import { decimal, parseAmount, today, WEIGHT_SOURCE_LABELS } from '$lib/nutrition';

  let { entries, readonly }: { entries: WeightEntryView[]; readonly: boolean } = $props();

  const RECENT = 7;
  const DATE_FORMAT: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' };
  const dateFormat = new Intl.DateTimeFormat(getLocale(), DATE_FORMAT);

  const recent = $derived(entries.slice(-RECENT).reverse());
  const todays = $derived(entries.find((entry) => entry.date === today() && entry.source === MANUAL_WEIGHT_SOURCE));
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
    });
  }
</script>

<section class="card">
  <h2>{m.weight_title()}</h2>
  {#if !readonly}
    <form class="entry" onsubmit={save}>
      <label><span>{m.weight_kg()}</span><input type="text" inputmode="decimal" autocomplete="off" placeholder={todays ? decimal(todays.kg) : ''} bind:value={kg} /></label>
      <label><span>{m.weight_fat()}</span><input type="text" inputmode="decimal" autocomplete="off" bind:value={fat} /></label>
      <button class="button" type="submit" disabled={busy || !kg.trim()}>{m.action_save()}</button>
    </form>
    <p class="muted small">{m.weight_precedence()}</p>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if recent.length}
    <ul>
      {#each recent as entry (entry.date)}
        <li>
          <span class="muted">{dateFormat.format(Date.parse(`${entry.date}T00:00:00Z`))}</span>
          <span class="value">
            <strong>{m.weight_value({ kg: decimal(entry.kg) })}</strong>
            {#if entry.fatPct !== null}<span class="muted small">{m.weight_fat_value({ pct: decimal(entry.fatPct) })}</span>{/if}
          </span>
          <span class="badge" class:neutral={entry.source !== MANUAL_WEIGHT_SOURCE}>{WEIGHT_SOURCE_LABELS[entry.source]()}</span>
          {#if !readonly && entry.source === MANUAL_WEIGHT_SOURCE}
            <button type="button" class="link" disabled={busy} onclick={() => run('borrado', () => api.removeWeight(entry.date))}>{m.action_remove()}</button>
          {:else}
            <span></span>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="muted">{m.weight_empty()}</p>
  {/if}
</section>

<style>
  .entry {
    display: grid;
    grid-template-columns: 1fr 1fr auto;
    align-items: end;
    gap: var(--sp-3);
  }
  label {
    display: grid;
    gap: var(--sp-1);
    font-size: 0.9rem;
  }
  ul {
    display: grid;
    gap: var(--sp-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: 7em 1fr auto 4em;
    align-items: baseline;
    gap: var(--sp-3);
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
    font-size: 0.85rem;
    cursor: pointer;
  }
  .small {
    font-size: 0.85rem;
  }
</style>
