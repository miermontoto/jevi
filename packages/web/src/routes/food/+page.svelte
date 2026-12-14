<script lang="ts">
  // /food: el día con navegación por fechas, totales y estado (el titular lo declara completo o parcial), comidas por
  // franja con sus líneas (cambiar gramos, quitar), el alta de alimentos y, con un runner, la estimación con ia; sin
  // consentimiento de salud, el que lo pide
  import { goto, invalidate } from '$app/navigation';
  import { addDays, MEAL_SLOTS, type DayCompleteness, type MealItemView } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { getLocale } from '$lib/i18n';
  import { DATE_PARAM, DAY_DEPENDENCY, FOOD_PATH } from '$lib/paths';
  import { grams as gramsLabel, kcal, parseAmount, SLOT_LABELS, SOURCE_LABELS, today } from '$lib/nutrition';
  import AddFood from '$lib/components/food/AddFood.svelte';
  import DayTotals from '$lib/components/food/DayTotals.svelte';
  import MealEstimates from '$lib/components/food/MealEstimates.svelte';
  import HealthConsent from '$lib/components/HealthConsent.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const DAY_FORMAT: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' };
  const dayFormat = new Intl.DateTimeFormat(getLocale(), DAY_FORMAT);

  let adding = $state(false);
  let editing = $state<{ id: number; amount: string } | null>(null);
  let busy = $state(false);
  let failed = $state(false);

  const day = $derived(data.day);
  // el agente puede estimar ya: consentimiento de ia y un ordenador confirmado
  const agentReady = $derived(!!data.agent?.aiConsent && !!data.agent.machines.some((machine) => machine.confirmed));
  const isToday = $derived(day?.date === today());
  const slots = $derived(
    MEAL_SLOTS.map((slot) => {
      const items = (day?.meals ?? []).filter((meal) => meal.slot === slot).flatMap((meal) => meal.items);
      return { slot, items, kcal: items.reduce((sum, item) => sum + item.nutrients.kcal, 0) };
    }).filter((group) => group.items.length),
  );

  const show = (date: string) => goto(date === today() ? FOOD_PATH : `${FOOD_PATH}?${DATE_PARAM}=${date}`, { keepFocus: true, noScroll: true });

  async function run(what: string, task: () => Promise<unknown>) {
    busy = true;
    failed = false;
    try {
      await task();
      await invalidate(DAY_DEPENDENCY);
    } catch (err) {
      console.error(`[food] ${what} fallido:`, err);
      failed = true;
    } finally {
      busy = false;
    }
  }

  const setCompleteness = (date: string, completeness: DayCompleteness) => run('estado del día', () => api.setCompleteness(date, completeness));

  function saveGrams(item: MealItemView, event: SubmitEvent) {
    event.preventDefault();
    const value = parseAmount(editing?.amount);
    if (!value || value <= 0) return;
    void run('cambio de gramos', async () => {
      await api.setItemGrams(item.id, value);
      editing = null;
    });
  }

  async function added() {
    adding = false;
    await invalidate(DAY_DEPENDENCY);
  }
</script>

<svelte:head><title>{m.tab_food()} · {m.app_name()}</title></svelte:head>

<h1>{m.tab_food()}</h1>

{#if day}
  <nav class="daynav">
    <button type="button" class="button secondary" aria-label={m.day_prev()} onclick={() => show(addDays(day.date, -1))}>‹</button>
    <strong>{dayFormat.format(Date.parse(`${day.date}T00:00:00Z`))}</strong>
    <button type="button" class="button secondary" aria-label={m.day_next()} onclick={() => show(addDays(day.date, 1))}>›</button>
    {#if !isToday}<button type="button" class="button secondary" onclick={() => show(today())}>{m.day_today()}</button>{/if}
  </nav>

  <section class="card">
    <DayTotals {day} />
    {#if !data.readonly && day.status !== 'unlogged'}
      {#if day.status === 'complete'}
        <button type="button" class="button secondary" disabled={busy} onclick={() => setCompleteness(day.date, 'partial')}>{m.day_mark_partial()}</button>
      {:else}
        <button type="button" class="button secondary" disabled={busy} onclick={() => setCompleteness(day.date, 'complete')}>{m.day_mark_complete()}</button>
        <p class="muted small">{m.day_status_hint()}</p>
      {/if}
    {/if}
  </section>

  {#if data.readonly}
    <p class="muted">{m.settings_readonly()}</p>
  {:else if adding}
    <AddFood date={day.date} onDone={added} onCancel={() => (adding = false)} />
  {:else}
    <button type="button" class="button" onclick={() => (adding = true)}>{m.food_add()}</button>
  {/if}

  {#if failed}<p class="error" role="alert">{m.error_generic()}</p>{/if}

  {#if data.agent?.available && !data.readonly}
    <MealEstimates date={day.date} estimates={data.estimates ?? []} ready={agentReady} />
  {/if}

  {#each slots as group (group.slot)}
    <section class="card">
      <h2>{SLOT_LABELS[group.slot]()} · {kcal(group.kcal)}</h2>
      <ul class="items">
        {#each group.items as item (item.id)}
          <li>
            <div class="line">
              <span>
                {item.name}{#if item.brand}<span class="muted"> · {item.brand}</span>{/if}
                <span class="badge neutral">{SOURCE_LABELS[item.source]()}</span>
              </span>
              <span class="amount">
                {#if item.grams !== null}<span class="muted">{gramsLabel(item.grams)}</span>{/if}
                {kcal(item.nutrients.kcal)}
              </span>
            </div>
            {#if !data.readonly}
              {#if editing?.id === item.id}
                <form class="edit" onsubmit={(event) => saveGrams(item, event)}>
                  <input type="text" inputmode="decimal" aria-label={m.food_amount()} bind:value={editing.amount} />
                  <button class="button" type="submit" disabled={busy}>{m.action_save()}</button>
                  <button type="button" class="button secondary" onclick={() => (editing = null)}>{m.action_cancel()}</button>
                </form>
              {:else}
                <div class="actions">
                  {#if item.grams !== null}
                    <button type="button" class="link" onclick={() => (editing = { id: item.id, amount: String(item.grams) })}>{m.item_edit_amount()}</button>
                  {/if}
                  <button type="button" class="link" disabled={busy} onclick={() => run('borrado', () => api.removeItem(item.id))}>{m.action_remove()}</button>
                </div>
              {/if}
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {:else}
    <p class="muted">{m.day_empty()}</p>
  {/each}
{:else}
  <p>{m.health_consent_needed()}</p>
  <HealthConsent readonly={data.readonly} />
{/if}

<style>
  .daynav {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
  }
  .daynav strong {
    flex: 1;
    text-align: center;
  }
  .daynav strong::first-letter {
    text-transform: uppercase;
  }
  .items {
    display: grid;
    gap: var(--sp-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .line {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--sp-3);
  }
  .amount {
    white-space: nowrap;
  }
  .actions,
  .edit {
    display: flex;
    gap: var(--sp-3);
    align-items: center;
  }
  .edit input {
    max-width: 7em;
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
