<script lang="ts">
  // la propuesta del agente para revisar: gramos editables por línea (la energía se recalcula a escala), quitar
  // líneas, avisos, la pregunta del agente y la etiqueta de ia. registrar manda las líneas que quedan con sus gramos; en
  // solo lectura se ve sin tocarla
  import { untrack } from 'svelte';
  import type { MealEstimateConfirm, MealEstimateView, MealProposal } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { aiLabel, BASIS_LABELS, WARNING_LABELS } from '$lib/agent';
  import { grams as gramsLabel, kcal, parseAmount } from '$lib/nutrition';

  let {
    estimate,
    proposal,
    busy,
    readonly = false,
    onConfirm,
  }: { estimate: MealEstimateView; proposal: MealProposal; busy: boolean; readonly?: boolean; onConfirm: (body: MealEstimateConfirm) => void } = $props();

  const ITEM_SEPARATOR = ': ';

  let lines = $state(untrack(() => proposal.items.map((item) => ({ grams: String(item.grams.est), keep: true }))));

  const lineKcal = (index: number): number => {
    const item = proposal.items[index]!;
    return (item.nutrients.kcal * (parseAmount(lines[index]!.grams) ?? 0)) / item.grams.est;
  };
  const kept = $derived(
    lines.flatMap((line, index) => {
      const value = parseAmount(line.grams);
      return line.keep && value && value > 0 ? [{ index, grams: value }] : [];
    }),
  );
  const total = $derived(kept.reduce((sum, line) => sum + lineKcal(line.index), 0));
</script>

<ul class="items">
  {#each proposal.items as item, i (i)}
    <li>
      <label class="check">
        <input type="checkbox" bind:checked={lines[i]!.keep} disabled={readonly} />
        <span>
          {item.name}{#if item.brand}<span class="muted"> · {item.brand}</span>{/if}
          {#if item.implicit}<span class="badge neutral">{m.estimate_implicit()}</span>{/if}
        </span>
      </label>
      <div class="row">
        <input type="text" inputmode="decimal" aria-label={m.food_amount()} bind:value={lines[i]!.grams} disabled={readonly || !lines[i]!.keep} />
        <span class="muted small">{BASIS_LABELS[item.basis]()} · {gramsLabel(item.grams.low)}–{gramsLabel(item.grams.high)}</span>
        <span class="amount">{kcal(lineKcal(i))}</span>
      </div>
    </li>
  {/each}
</ul>
{#each proposal.warnings as warning, w (w)}
  <p class="notice small">{warning.item === null ? '' : `${proposal.items[warning.item]?.name}${ITEM_SEPARATOR}`}{WARNING_LABELS[warning.code]()}</p>
{/each}
{#if proposal.question}<p>{m.estimate_question({ question: proposal.question })}</p>{/if}
<p><strong>{m.estimate_total({ kcal: kcal(total) })}</strong></p>
{#if estimate.ai}<p class="muted small">{aiLabel(estimate.ai)}</p>{/if}
{#if !readonly}<button type="button" class="button" disabled={busy || !kept.length} onclick={() => onConfirm({ items: kept })}>{m.estimate_confirm()}</button>{/if}

<style>
  .items {
    display: grid;
    gap: var(--sp-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .items li {
    display: grid;
    gap: var(--sp-2);
  }
  .row,
  .check {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
    align-items: center;
  }
  .row input {
    width: auto;
    max-width: 7em;
  }
  .amount {
    margin-left: auto;
    white-space: nowrap;
  }
  .small {
    font-size: 0.85rem;
  }
</style>
