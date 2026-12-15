<script lang="ts">
  // el cuerpo de una evaluación del agente (la semanal o la de un entreno): resumen, puntuaciones contra el ancla que
  // calculó jevi, observaciones y recomendaciones con su métrica de éxito. todo es texto del agente: se pinta plano
  import type { EvaluationBody } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { ANCHOR_LABELS } from '$lib/metrics';

  let { review }: { review: EvaluationBody } = $props();

  const SCORE_MAX = 5;
  const SEPARATOR = ' · ';
</script>

<p class="summary">{review.summary}</p>
{#if review.scores.length}
  <h3>{m.reviews_scores_title()}</h3>
  <ul>
    {#each review.scores as score (score.dimension)}
      <li>
        <div class="split">
          <span>{ANCHOR_LABELS[score.dimension]()}</span>
          <span class="score" aria-label={m.reviews_score({ score: score.score })}>
            {#each Array.from({ length: SCORE_MAX }, (_, i) => i < score.score) as on, i (i)}<span class="dot" class:on></span>{/each}
          </span>
        </div>
        {#if score.score !== score.anchor}<p class="muted small">{m.weekly_score_moved({ anchor: score.anchor })}{#if score.deltaReason}{SEPARATOR}{score.deltaReason}{/if}</p>{/if}
      </li>
    {/each}
  </ul>
{/if}
{#if review.findings.length}
  <h3>{m.weekly_findings()}</h3>
  <ul class="bullets">
    {#each review.findings as finding, i (i)}<li>{finding.text}</li>{/each}
  </ul>
{/if}
{#if review.recommendations.length}
  <h3>{m.weekly_recommendations()}</h3>
  <ul class="bullets">
    {#each review.recommendations as rec, i (i)}
      <li>{rec.text} <span class="muted small">{m.weekly_success_metric({ metric: rec.successMetric })}</span></li>
    {/each}
  </ul>
{/if}

<style>
  .summary {
    white-space: pre-line;
  }
  h3 {
    margin: var(--sp-2) 0 0;
    font-size: 0.9rem;
  }
  ul {
    display: grid;
    gap: var(--sp-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .bullets {
    padding-left: var(--sp-4);
    list-style: disc;
  }
  .split {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--sp-4);
  }
  .small {
    font-size: 0.85rem;
  }
  .score {
    display: inline-flex;
    gap: var(--sp-1);
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--muted) 24%, transparent);
  }
  .dot.on {
    background: var(--accent);
  }
</style>
