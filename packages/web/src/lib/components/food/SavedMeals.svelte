<script lang="ts">
  // comidas guardadas: un toque las registra ese día, en el momento elegido o en el suyo, con la foto de nutrientes
  // de cuando se guardaron. con manage, también se borran
  import { untrack } from 'svelte';
  import type { MealSlot, SavedMeal } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { kcal, SLOT_LABELS } from '$lib/nutrition';

  let {
    meals: initial,
    date,
    slot = null,
    manage = false,
    onLogged,
  }: { meals: SavedMeal[]; date: string; slot?: MealSlot | null; manage?: boolean; onLogged: () => void } = $props();

  let meals = $state(untrack(() => initial));
  let busy = $state(false);
  let failed = $state(false);

  async function run(what: string, task: () => Promise<void>) {
    busy = true;
    failed = false;
    try {
      await task();
    } catch (err) {
      console.error(`[food] ${what} fallido:`, err);
      failed = true;
    } finally {
      busy = false;
    }
  }

  const add = (meal: SavedMeal) =>
    run('comida guardada', async () => {
      await api.logSavedMeal(meal.id, { localDate: date, slot: slot ?? meal.slot });
      onLogged();
    });

  function remove(meal: SavedMeal) {
    if (!confirm(m.saved_meal_delete_confirm({ name: meal.name }))) return;
    void run('borrado de comida guardada', async () => {
      await api.deleteSavedMeal(meal.id);
      meals = meals.filter((other) => other.id !== meal.id);
    });
  }
</script>

{#if meals.length}
  <ul class="meals">
    {#each meals as meal (meal.id)}
      <li>
        <div class="about">
          <strong>{meal.name}</strong>
          <span class="muted small">{SLOT_LABELS[meal.slot]()} · {kcal(meal.totals.kcal)} · {meal.items.map((item) => item.name).join(', ')}</span>
        </div>
        <div class="actions">
          <button type="button" class="button" disabled={busy} onclick={() => add(meal)}>{m.action_add()}</button>
          {#if manage}<button type="button" class="link" disabled={busy} onclick={() => remove(meal)}>{m.action_delete()}</button>{/if}
        </div>
      </li>
    {/each}
  </ul>
{:else}
  <p class="muted">{m.saved_meals_empty()}</p>
{/if}
{#if failed}<p class="error" role="alert">{m.error_generic()}</p>{/if}

<style>
  .meals {
    display: grid;
    gap: var(--sp-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--sp-3);
  }
  .about {
    display: grid;
    gap: var(--sp-1);
    min-width: 0;
  }
  .about span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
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
