<script lang="ts">
  // /food/recipes: las recetas del titular con lo que trae una ración, crearlas, editarlas y borrarlas. se registran
  // desde la búsqueda de alimentos por raciones; lo ya registrado con una receta no cambia al editarla
  import { untrack } from 'svelte';
  import type { Recipe } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { FOOD_PATH } from '$lib/paths';
  import { decimal, grams as gramsLabel, kcal } from '$lib/nutrition';
  import RecipeEditor from '$lib/components/food/RecipeEditor.svelte';
  import HealthConsent from '$lib/components/HealthConsent.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  let recipes = $state(untrack(() => data.recipes));
  // null: ninguna abierta; 'new': una nueva
  let editing = $state<Recipe | 'new' | null>(null);
  let busy = $state(false);
  let failed = $state(false);

  function saved(recipe: Recipe) {
    const rest = (recipes ?? []).filter((other) => other.id !== recipe.id);
    recipes = [...rest, recipe].sort((a, b) => a.name.localeCompare(b.name));
    editing = null;
  }

  async function remove(recipe: Recipe) {
    if (!confirm(m.recipe_delete_confirm({ name: recipe.name }))) return;
    busy = true;
    failed = false;
    try {
      await api.deleteRecipe(recipe.id);
      recipes = (recipes ?? []).filter((other) => other.id !== recipe.id);
    } catch (err) {
      console.error('[recipes] borrado fallido:', err);
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>{m.recipes_title()} · {m.app_name()}</title></svelte:head>

<a href={FOOD_PATH}>‹ {m.tab_food()}</a>
<h1>{m.recipes_title()}</h1>

{#if recipes}
  {#if editing}
    {#key editing}
      <RecipeEditor recipe={editing === 'new' ? null : editing} onSaved={saved} onCancel={() => (editing = null)} />
    {/key}
  {:else if !data.readonly}
    <button type="button" class="button" onclick={() => (editing = 'new')}>{m.recipe_new()}</button>
  {/if}

  {#if failed}<p class="error" role="alert">{m.error_generic()}</p>{/if}

  {#each recipes as recipe (recipe.id)}
    <section class="card">
      <h2>{recipe.name}</h2>
      <p>
        <strong>{m.recipe_per_serving({ grams: gramsLabel(recipe.servingG) })}: {kcal(recipe.perServing.kcal)}</strong>
        <span class="muted">· {m.recipe_servings_value({ servings: decimal(recipe.servings) })}</span>
      </p>
      <p class="muted small">{recipe.items.map((item) => `${item.name} (${gramsLabel(item.grams)})`).join(', ')}</p>
      {#if !data.readonly && !editing}
        <div class="actions">
          <button type="button" class="link" onclick={() => (editing = recipe)}>{m.recipe_edit()}</button>
          <button type="button" class="link" disabled={busy} onclick={() => remove(recipe)}>{m.action_delete()}</button>
        </div>
      {/if}
    </section>
  {:else}
    <p class="muted">{m.recipes_empty()}</p>
  {/each}
{:else}
  <p>{m.health_consent_needed()}</p>
  <HealthConsent readonly={data.readonly} />
{/if}

<style>
  .actions {
    display: flex;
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
