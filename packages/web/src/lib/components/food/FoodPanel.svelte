<script lang="ts">
  // ficha para registrar un alimento: valores por 100 g, raciones (las de la fuente y la del envase), gramos con
  // vista previa, aviso atwater-ue si la energía declarada no cuadra con los macros y la atribución de off
  import { untrack } from 'svelte';
  import { GRAMS_PER_100, scaleNutrients, type FoodDetail, type MealItemBasis } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { decimal, grams as gramsLabel, kcal, parseAmount, SOURCE_LABELS } from '$lib/nutrition';

  let {
    food,
    busy,
    onAdd,
  }: {
    food: FoodDetail;
    busy: boolean;
    onAdd: (grams: number, basis: Exclude<MealItemBasis, 'manual'>) => void;
  } = $props();

  const portions = $derived([...food.portions, ...(food.servingG ? [{ label: m.food_serving(), grams: food.servingG }] : [])]);
  // por defecto la ración del envase o 100 g; la ficha se monta de nuevo con cada alimento
  let amount = $state(untrack(() => String(food.servingG ?? GRAMS_PER_100)));
  let portionGrams = $state<number | null>(untrack(() => food.servingG));
  const grams = $derived(parseAmount(amount));
  const preview = $derived(grams && grams > 0 ? scaleNutrients(food.per100, grams / GRAMS_PER_100) : null);

  function pick(value: number) {
    amount = String(value);
    portionGrams = value;
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (grams && grams > 0) onAdd(grams, grams === portionGrams ? 'portion' : 'grams');
  }
</script>

<form class="panel" onsubmit={submit}>
  <div>
    <strong>{food.name}</strong>
    {#if food.brand}<span class="muted"> · {food.brand}</span>{/if}
    <span class="badge">{SOURCE_LABELS[food.source]()}</span>
  </div>
  <p class="muted">
    {m.food_per_100()}: {kcal(food.per100.kcal)} · {m.macro_protein()} {gramsLabel(food.per100.protein)} · {m.macro_carbs()}
    {gramsLabel(food.per100.carbs)} · {m.macro_fat()} {gramsLabel(food.per100.fat)}
  </p>
  {#if food.atwater.warn}
    <p class="notice" role="status">{m.food_atwater_warning({ declared: decimal(food.per100.kcal), expected: decimal(food.atwater.expectedKcal) })}</p>
  {/if}

  {#if portions.length}
    <div class="chips">
      {#each portions as portion (portion.label)}
        <button type="button" class="chip" class:active={portionGrams === portion.grams && grams === portion.grams} onclick={() => pick(portion.grams)}>
          {portion.label} · {gramsLabel(portion.grams)}
        </button>
      {/each}
    </div>
  {/if}

  <label>
    <span>{m.food_amount()}</span>
    <input type="text" inputmode="decimal" autocomplete="off" required bind:value={amount} />
  </label>
  {#if preview}
    <p>
      <strong>{kcal(preview.kcal)}</strong>
      <span class="muted">
        · {m.macro_protein()} {gramsLabel(preview.protein)} · {m.macro_carbs()} {gramsLabel(preview.carbs)} · {m.macro_fat()}
        {gramsLabel(preview.fat)}</span
      >
    </p>
  {/if}
  <button class="button" type="submit" disabled={busy || !preview}>{m.action_add()}</button>
  {#if food.source === 'off'}<p class="muted small">{m.off_attribution()}</p>{/if}
</form>

<style>
  .panel {
    display: grid;
    gap: var(--sp-3);
  }
  label {
    display: grid;
    gap: var(--sp-1);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .chip {
    padding: var(--sp-1) var(--sp-3);
    border: 1px solid var(--rule);
    border-radius: 999px;
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 0.9rem;
    cursor: pointer;
  }
  .chip.active {
    border-color: var(--accent);
    color: var(--accent);
  }
  .small {
    font-size: 0.8rem;
  }
</style>
