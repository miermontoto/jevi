<script lang="ts">
  // kcal, macros y fibra de un formulario (por 100 g o de una línea entera, según quien lo use)
  import { m } from '$lib/paraglide/messages';
  import type { NutrientDraft } from '$lib/nutrition';

  let { draft = $bindable() }: { draft: NutrientDraft } = $props();

  const FIELDS: { key: keyof NutrientDraft; label: () => string; required: boolean }[] = [
    { key: 'kcal', label: m.field_kcal, required: true },
    { key: 'protein', label: m.field_protein, required: true },
    { key: 'carbs', label: m.field_carbs, required: true },
    { key: 'fat', label: m.field_fat, required: true },
    { key: 'fiber', label: m.field_fiber, required: false },
  ];
</script>

<div class="fields">
  {#each FIELDS as field (field.key)}
    <label>
      <span>{field.label()}</span>
      <input type="text" inputmode="decimal" autocomplete="off" required={field.required} bind:value={draft[field.key]} />
    </label>
  {/each}
</div>

<style>
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: var(--sp-3);
  }
  label {
    display: grid;
    gap: var(--sp-1);
    font-size: 0.9rem;
  }
</style>
