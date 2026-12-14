<script lang="ts">
  // totales del día (solo lo confirmado) con su estado: sin registrar, parcial o completo
  import type { DayLogResponse } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { grams, kcal, STATUS_LABELS } from '$lib/nutrition';

  let { day }: { day: DayLogResponse } = $props();

  const macros = $derived([
    { label: m.macro_protein(), value: day.totals.protein },
    { label: m.macro_carbs(), value: day.totals.carbs },
    { label: m.macro_fat(), value: day.totals.fat },
    ...(day.totals.fiber === null ? [] : [{ label: m.macro_fiber(), value: day.totals.fiber }]),
  ]);
</script>

<div class="totals">
  <div class="head">
    <strong class="kcal">{kcal(day.totals.kcal)}</strong>
    <span class="badge" class:neutral={day.status !== 'complete'}>{STATUS_LABELS[day.status]()}</span>
  </div>
  <dl>
    {#each macros as macro (macro.label)}
      <div><dt class="muted">{macro.label}</dt><dd>{grams(macro.value)}</dd></div>
    {/each}
  </dl>
</div>

<style>
  .totals {
    display: grid;
    gap: var(--sp-2);
  }
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sp-3);
  }
  .kcal {
    font-size: 1.6rem;
  }
  dl {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(80px, 1fr));
    gap: var(--sp-2);
  }
  dt {
    font-size: 0.8rem;
  }
</style>
