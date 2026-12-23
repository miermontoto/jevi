<script lang="ts">
  // la energía y los macros del día contra los objetivos: lo que queda, en el centro del anillo; sin objetivos, lo
  // comido y el enlace para fijarlos
  import Plus from '@lucide/svelte/icons/plus';
  import type { DayLogResponse } from '@jevi/contracts';
  import Ring from '$lib/components/charts/Ring.svelte';
  import { m } from '$lib/paraglide/messages';
  import { grams, integer, kcal, STATUS_LABELS } from '$lib/nutrition';
  import { ADD_PARAM, FOOD_PATH, REVIEWS_PATH } from '$lib/paths';
  import { fuelLine, type FuelTargets } from '$lib/today';

  let { day, targets, readonly }: { day: DayLogResponse; targets: FuelTargets | null; readonly: boolean } = $props();

  const PCT = 100;
  const MACROS = [
    { key: 'protein', label: m.macro_protein },
    { key: 'carbs', label: m.macro_carbs },
    { key: 'fat', label: m.macro_fat },
  ] as const;

  const energy = $derived(fuelLine('kcal', day.totals, targets));
  const macros = $derived(MACROS.map((macro) => ({ ...macro, ...fuelLine(macro.key, day.totals, targets) })));
  const caption = $derived(energy.left === null ? m.today_kcal_eaten() : energy.left < 0 ? m.today_kcal_over() : m.today_kcal_left());
  const summary = $derived(energy.target === null ? kcal(energy.eaten) : m.today_kcal_of({ eaten: integer(energy.eaten), target: integer(energy.target) }));
  const fill = (eaten: number, target: number) => `${Math.min(eaten / Math.max(target, 1), 1) * PCT}%`;
</script>

<section class="card">
  <div class="card-head">
    <h2>{m.today_energy_title()}</h2>
    <span class="badge" class:neutral={day.status !== 'complete'}>{STATUS_LABELS[day.status]()}</span>
  </div>

  <div class="fuel">
    <Ring value={energy.eaten} max={energy.target} label={summary}>
      <strong class="num big">{integer(Math.abs(energy.left ?? energy.eaten))}</strong>
      <span class="muted small">{caption}</span>
    </Ring>
    <dl>
      {#each macros as macro (macro.key)}
        <div class="macro">
          <dt>{macro.label()}</dt>
          <dd><strong class="num">{integer(macro.eaten)}</strong><span class="muted small">{macro.target === null ? 'g' : `/ ${grams(Math.round(macro.target))}`}</span></dd>
          {#if macro.target !== null}
            <span class="meter {macro.key}" aria-hidden="true"><span style:width={fill(macro.eaten, macro.target)}></span></span>
          {/if}
        </div>
      {/each}
    </dl>
  </div>

  <p class="muted small">{targets ? summary : m.today_no_targets()}</p>

  {#if !readonly}
    <div class="actions">
      <a class="button" href="{FOOD_PATH}?{ADD_PARAM}=1"><Plus size={20} aria-hidden="true" />{m.today_log_food()}</a>
      {#if !targets}<a class="button secondary" href={REVIEWS_PATH}>{m.today_set_goal()}</a>{/if}
    </div>
  {/if}
</section>

<style>
  .fuel {
    display: grid;
    grid-template-columns: minmax(120px, 160px) 1fr;
    align-items: center;
    gap: var(--sp-5);
  }
  dl {
    display: grid;
    gap: var(--sp-4);
  }
  .macro {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: baseline;
    gap: var(--sp-1) var(--sp-2);
  }
  dt {
    font-weight: 500;
  }
  dd {
    display: flex;
    align-items: baseline;
    gap: var(--sp-1);
  }
  dd .num {
    font-size: 1.35rem;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .actions .button {
    flex: 1 0 auto;
  }
  .meter {
    grid-column: 1 / -1;
    height: 8px;
    overflow: hidden;
    border-radius: 4px;
    background: color-mix(in srgb, var(--hue) 20%, transparent);
  }
  .meter span {
    display: block;
    height: 100%;
    border-radius: 4px;
    background: var(--hue);
    transition: width 0.5s ease-out;
  }
  .protein {
    --hue: var(--protein);
  }
  .carbs {
    --hue: var(--carbs);
  }
  .fat {
    --hue: var(--fat);
  }
</style>
