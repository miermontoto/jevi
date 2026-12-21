<script lang="ts">
  // /food: el día con navegación por fechas, totales y estado (el titular lo declara completo o parcial), comidas por
  // franja con sus líneas (cambiar gramos, quitar) y guardarlas para repetirlas, el alta de alimentos, el enlace a
  // las recetas y, con un runner, la estimación con ia; sin consentimiento de salud, el que lo pide
  import { goto, invalidate } from '$app/navigation';
  import {
    addDays,
    MAX_ITEM_KCAL,
    MEAL_LIBRARY_ERRORS,
    MEAL_LIBRARY_LIMITS,
    MEAL_SLOTS,
    NUTRITION_ERRORS,
    type DayCompleteness,
    type MealItemView,
    type MealSlot,
  } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode } from '$lib/api';
  import { getLocale } from '$lib/i18n';
  import { DATE_PARAM, DAY_DEPENDENCY, FOOD_PATH, RECIPES_PATH } from '$lib/paths';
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
  let failure = $state<string | null>(null);
  let saving = $state<{ slot: MealSlot; name: string } | null>(null);
  let saveNotice = $state<string | null>(null);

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
    failure = null;
    try {
      await task();
      await invalidate(DAY_DEPENDENCY);
    } catch (err) {
      if (apiErrorCode(err) === NUTRITION_ERRORS.tooMuchEnergy) failure = m.food_too_much_energy({ max: MAX_ITEM_KCAL });
      else {
        console.error(`[food] ${what} fallido:`, err);
        failure = m.error_generic();
      }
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

  async function saveMeal(event: SubmitEvent) {
    event.preventDefault();
    const name = saving?.name.trim();
    if (!saving || !name || !day) return;
    busy = true;
    saveNotice = null;
    try {
      await api.saveMeal({ name, localDate: day.date, slot: saving.slot });
      saving = null;
      saveNotice = m.saved_meal_saved();
    } catch (err) {
      const code = apiErrorCode(err);
      if (code === MEAL_LIBRARY_ERRORS.libraryFull) saveNotice = m.library_full();
      else if (code === MEAL_LIBRARY_ERRORS.tooManyItems) saveNotice = m.saved_meal_too_many();
      else {
        console.error('[food] guardar comida fallido:', err);
        failure = m.error_generic();
      }
    } finally {
      busy = false;
    }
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
    <div class="row">
      <button type="button" class="button" onclick={() => (adding = true)}>{m.food_add()}</button>
      <a class="button secondary" href={RECIPES_PATH}>{m.recipes_title()}</a>
    </div>
  {/if}

  {#if failure}<p class="error" role="alert">{failure}</p>{/if}
  {#if saveNotice}<p class="notice" role="status">{saveNotice}</p>{/if}

  {#if data.agent?.available && (!data.readonly || data.estimates?.length)}
    <MealEstimates date={day.date} estimates={data.estimates ?? []} ready={agentReady} readonly={data.readonly} />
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
      {#if !data.readonly}
        {#if saving?.slot === group.slot}
          <form class="edit" onsubmit={saveMeal}>
            <input
              class="name"
              type="text"
              required
              maxlength={MEAL_LIBRARY_LIMITS.nameChars}
              aria-label={m.field_name()}
              placeholder={m.saved_meal_name_placeholder()}
              bind:value={saving.name}
            />
            <button class="button" type="submit" disabled={busy}>{m.action_save()}</button>
            <button type="button" class="button secondary" onclick={() => (saving = null)}>{m.action_cancel()}</button>
          </form>
        {:else}
          <button type="button" class="link" onclick={() => (saving = { slot: group.slot, name: '' })}>{m.saved_meal_save()}</button>
        {/if}
      {/if}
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
  .row {
    display: flex;
    flex-wrap: wrap;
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
  .edit input.name {
    flex: 1;
    max-width: none;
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
