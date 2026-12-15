<script lang="ts">
  // la evaluación de un entreno con el agente del titular, en su tarjeta: el botón (si se puede pedir), el feed en vivo
  // mientras su ordenador trabaja, la pregunta que espera respuesta y la evaluación con su etiqueta de ia y el control
  // de informar. el estado lo sondea la página; onchange lo recarga tras cada acción
  import type { AgentError, WorkoutEvaluationView } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode } from '$lib/api';
  import { AGENT_ERROR_TEXT, aiLabel } from '$lib/agent';
  import AgentQuestion from '$lib/components/AgentQuestion.svelte';
  import RunFeed from '$lib/components/RunFeed.svelte';
  import EvaluationReport from './EvaluationReport.svelte';

  let {
    workoutId,
    evaluation,
    blocked,
    readonly,
    onchange,
  }: { workoutId: string; evaluation: WorkoutEvaluationView | null; blocked: AgentError | null; readonly: boolean; onchange: () => Promise<unknown> } = $props();

  let busy = $state(false);
  let error = $state<string | null>(null);

  const canRequest = $derived(!readonly && blocked === null && (!evaluation || evaluation.status === 'failed'));

  async function run(what: string, task: () => Promise<unknown>) {
    busy = true;
    error = null;
    try {
      await task();
      await onchange();
    } catch (err) {
      console.error(`[workout] ${what} fallido:`, err);
      error = AGENT_ERROR_TEXT[apiErrorCode(err) as AgentError]?.() ?? m.error_generic();
    } finally {
      busy = false;
    }
  }
</script>

<div class="review">
  {#if evaluation?.status === 'evaluating'}
    {#if evaluation.question}
      <AgentQuestion question={evaluation.question} {readonly} onchange={onchange} />
    {:else}
      <p role="status" class="small">{m.workout_waiting()}</p>
      {#if evaluation.live && evaluation.runId !== null}<RunFeed runId={evaluation.runId} onend={onchange} />{/if}
    {/if}
  {:else if evaluation?.status === 'failed'}
    <p class="notice">{m.workout_failed()}</p>
  {/if}
  {#if canRequest}
    <div class="row">
      <button type="button" class="button secondary" disabled={busy} onclick={() => run('petición', () => api.requestWorkoutEvaluation(workoutId))}>
        {evaluation ? m.weekly_retry() : m.workout_request()}
      </button>
    </div>
  {/if}
  {#if evaluation?.status === 'done' && evaluation.evaluation}
    <EvaluationReport review={evaluation.evaluation} />
    {#if evaluation.ai}<p class="muted small">{aiLabel(evaluation.ai)}</p>{/if}
    {#if evaluation.reported}
      <p class="muted small">{m.weekly_reported()}</p>
    {:else if !readonly}
      <div class="row">
        <button type="button" class="button secondary" disabled={busy} onclick={() => run('informe', () => api.reportWorkoutEvaluation(evaluation.id))}>{m.weekly_report()}</button>
      </div>
    {/if}
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<style>
  .review {
    display: grid;
    gap: var(--sp-2);
  }
  .review:empty {
    display: none;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .small {
    font-size: 0.85rem;
  }
</style>
