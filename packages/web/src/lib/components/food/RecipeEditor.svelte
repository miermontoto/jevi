<script lang="ts">
  // editor de una receta: nombre, raciones, peso cocinado opcional e ingredientes (búsqueda de alimentos, gramos en
  // crudo); la vista previa por ración sale de recipeNutrition, el mismo cálculo que hace la api al guardarla
  import { untrack } from 'svelte';
  import {
    GRAMS_PER_100,
    MEAL_LIBRARY_ERRORS,
    MEAL_LIBRARY_LIMITS,
    NUTRITION_ERRORS,
    recipeNutrition,
    scaleNutrients,
    type FoodHit,
    type FoodRef,
    type Nutrients,
    type Recipe,
    type RecipeInput,
  } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode } from '$lib/api';
  import { grams as gramsLabel, kcal, parseAmount, SOURCE_LABELS } from '$lib/nutrition';

  let { recipe, onSaved, onCancel }: { recipe: Recipe | null; onSaved: (recipe: Recipe) => void; onCancel: () => void } = $props();

  const SEARCH_DEBOUNCE_MS = 250;
  const DEFAULT_GRAMS = String(GRAMS_PER_100);

  interface Ingredient {
    key: number;
    ref: FoodRef;
    name: string;
    source: FoodHit['source'];
    per100: Nutrients;
    amount: string;
  }

  const initial = untrack(() => recipe);
  let name = $state(initial?.name ?? '');
  let servings = $state(String(initial?.servings ?? 1));
  let cooked = $state(initial?.cookedWeightG ? String(initial.cookedWeightG) : '');
  // la foto de cada línea vuelve a por 100 g para recalcular al cambiar los gramos
  let ingredients = $state<Ingredient[]>(
    (initial?.items ?? []).map((item, key) => ({
      key,
      ref: item.ref,
      name: item.name,
      source: item.source,
      per100: scaleNutrients(item.nutrients, GRAMS_PER_100 / item.grams),
      amount: String(item.grams),
    })),
  );
  let nextKey = untrack(() => ingredients.length);
  let query = $state('');
  let results = $state<FoodHit[]>([]);
  let busy = $state(false);
  let error = $state<string | null>(null);

  // los mínimos de la api: por debajo, la ración o los gramos no cuentan
  const atLeast = (raw: string, min: number): number | null => {
    const value = parseAmount(raw);
    return value !== null && value >= min ? value : null;
  };
  const lines = $derived(ingredients.map((item) => ({ item, grams: atLeast(item.amount, MEAL_LIBRARY_LIMITS.minGrams) })));
  const servingsValue = $derived(atLeast(servings, MEAL_LIBRARY_LIMITS.minServings));
  const nutrition = $derived(
    servingsValue && lines.length && lines.every((line) => line.grams)
      ? recipeNutrition(
          lines.map(({ item, grams }) => ({ grams: grams!, nutrients: scaleNutrients(item.per100, grams! / GRAMS_PER_100) })),
          servingsValue,
          atLeast(cooked, MEAL_LIBRARY_LIMITS.minGrams),
        )
      : null,
  );

  // la última búsqueda gana; una receta no lleva otra
  let searchSeq = 0;
  $effect(() => {
    const q = query.trim();
    const seq = ++searchSeq;
    if (!q) {
      results = [];
      return;
    }
    const timer = setTimeout(
      () =>
        api
          .searchFoods(q)
          .then(({ results: hits }) => {
            if (seq === searchSeq) results = hits.filter((hit) => hit.source !== 'recipe');
          })
          .catch((err: unknown) => console.error('[recipes] búsqueda fallida:', err)),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  });

  function add(hit: FoodHit) {
    ingredients.push({ key: nextKey++, ref: hit.ref, name: hit.name, source: hit.source, per100: hit.per100, amount: DEFAULT_GRAMS });
    query = '';
  }

  const remove = (index: number) => ingredients.splice(index, 1);

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!nutrition || !name.trim() || !servingsValue) return;
    const input: RecipeInput = {
      name: name.trim(),
      servings: servingsValue,
      cookedWeightG: atLeast(cooked, MEAL_LIBRARY_LIMITS.minGrams),
      items: lines.map(({ item, grams }) => ({ ref: item.ref, grams: grams! })),
    };
    busy = true;
    error = null;
    try {
      onSaved(recipe ? await api.updateRecipe(recipe.id, input) : await api.createRecipe(input));
    } catch (err) {
      const code = apiErrorCode(err);
      if (code === NUTRITION_ERRORS.unknownFood) error = m.food_unknown();
      else if (code === MEAL_LIBRARY_ERRORS.libraryFull) error = m.library_full();
      else if (code === NUTRITION_ERRORS.tooMuchEnergy) error = m.recipe_implausible();
      else {
        console.error('[recipes] guardado fallido:', err);
        error = m.error_generic();
      }
    } finally {
      busy = false;
    }
  }
</script>

<form class="card form" onsubmit={save}>
  <h2>{recipe ? recipe.name : m.recipe_new()}</h2>
  <label><span>{m.field_name()}</span><input type="text" required maxlength={MEAL_LIBRARY_LIMITS.nameChars} bind:value={name} /></label>
  <div class="row">
    <label><span>{m.recipe_servings()}</span><input type="text" inputmode="decimal" required bind:value={servings} /></label>
    <label><span>{m.recipe_cooked_weight()}</span><input type="text" inputmode="decimal" bind:value={cooked} /></label>
  </div>
  <p class="muted small">{m.recipe_cooked_hint()}</p>

  <h3>{m.recipe_ingredients()}</h3>
  {#if ingredients.length}
    <ul class="items">
      {#each ingredients as item, index (item.key)}
        {@const grams = atLeast(item.amount, MEAL_LIBRARY_LIMITS.minGrams)}
        <li>
          <span class="name">{item.name} <span class="badge neutral">{SOURCE_LABELS[item.source]()}</span></span>
          <input type="text" inputmode="decimal" aria-label={m.recipe_ingredient_grams()} bind:value={item.amount} />
          <span class="muted">{grams ? kcal((item.per100.kcal * grams) / GRAMS_PER_100) : ''}</span>
          <button type="button" class="link" onclick={() => remove(index)}>{m.action_remove()}</button>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="muted">{m.recipe_no_ingredients()}</p>
  {/if}

  {#if ingredients.length < MEAL_LIBRARY_LIMITS.recipeItems}
    <input type="search" placeholder={m.recipe_ingredient_search()} aria-label={m.recipe_ingredient_search()} bind:value={query} />
    {#if results.length}
      <ul class="results">
        {#each results as hit (hit.ref)}
          <li>
            <button type="button" class="hit" onclick={() => add(hit)}>
              <span>{hit.name}{#if hit.brand}<span class="muted"> · {hit.brand}</span>{/if}</span>
              <span class="muted">{kcal(hit.per100.kcal)} · {m.food_per_100()}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}

  {#if nutrition}
    <p>
      <strong>{m.recipe_per_serving({ grams: gramsLabel(nutrition.servingG) })}: {kcal(nutrition.perServing.kcal)}</strong>
      <span class="muted">
        · {m.macro_protein()} {gramsLabel(nutrition.perServing.protein)} · {m.macro_carbs()} {gramsLabel(nutrition.perServing.carbs)} · {m.macro_fat()}
        {gramsLabel(nutrition.perServing.fat)}</span
      >
    </p>
  {/if}

  <div class="row">
    <button class="button" type="submit" disabled={busy || !nutrition || !name.trim()}>{m.action_save()}</button>
    <button type="button" class="button secondary" onclick={onCancel}>{m.action_cancel()}</button>
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</form>

<style>
  .form {
    display: grid;
    gap: var(--sp-3);
  }
  label {
    display: grid;
    gap: var(--sp-1);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .row label {
    flex: 1 1 10em;
  }
  h3 {
    margin: 0;
  }
  .items,
  .results {
    display: grid;
    gap: var(--sp-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .items li {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
  }
  .items .name {
    flex: 1;
    min-width: 0;
  }
  .items input {
    max-width: 6em;
  }
  .hit {
    display: flex;
    width: 100%;
    justify-content: space-between;
    gap: var(--sp-3);
    padding: var(--sp-2) 0;
    border: 0;
    border-bottom: 1px solid var(--rule);
    background: none;
    color: var(--text);
    font: inherit;
    text-align: start;
    cursor: pointer;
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
