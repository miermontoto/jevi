<script lang="ts">
  // objetivo de peso (guardado en este navegador): tipo y ritmo con su tope; al cambiarlo se recalcula la semana
  import { invalidate } from '$app/navigation';
  import { GOAL_KINDS, GOAL_RATES, type Goal } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { decimal, parseAmount } from '$lib/nutrition';
  import { GOAL_LABELS, METRICS_DEPENDENCY, saveGoal } from '$lib/metrics';

  let { goal }: { goal: Goal } = $props();

  const RATE_STEP = 0.05;
  const max = $derived(GOAL_RATES[goal.kind].max);

  function update(next: Goal) {
    saveGoal(next);
    void invalidate(METRICS_DEPENDENCY);
  }

  function setKind(event: Event) {
    const kind = GOAL_KINDS.find((k) => k === (event.currentTarget as HTMLSelectElement).value) ?? goal.kind;
    update({ kind, ratePctPerWeek: GOAL_RATES[kind].default });
  }

  function setRate(event: Event) {
    const rate = parseAmount((event.currentTarget as HTMLInputElement).value);
    if (rate !== null) update({ kind: goal.kind, ratePctPerWeek: Math.min(Math.max(rate, 0), max) });
  }
</script>

<section class="card">
  <h2>{m.reviews_goal()}</h2>
  <select value={goal.kind} onchange={setKind} aria-label={m.reviews_goal()}>
    {#each GOAL_KINDS as kind (kind)}<option value={kind}>{GOAL_LABELS[kind]()}</option>{/each}
  </select>
  {#if max > 0}
    <label>
      <span>{m.reviews_rate()}</span>
      <input type="number" inputmode="decimal" min="0" {max} step={RATE_STEP} value={goal.ratePctPerWeek} onchange={setRate} />
    </label>
    <p class="muted small">{m.reviews_rate_max({ max: decimal(max) })}</p>
  {/if}
</section>

<style>
  label {
    display: grid;
    gap: var(--sp-1);
    font-size: 0.9rem;
  }
  .small {
    font-size: 0.85rem;
  }
</style>
