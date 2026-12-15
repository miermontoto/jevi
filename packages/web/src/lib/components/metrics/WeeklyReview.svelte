<script lang="ts">
  // la revisión semanal con el agente del titular: la petición fija de los lunes (si este servidor los programa), el
  // botón de una semana cerrada, la evaluación con su etiqueta de ia y el control de informar, y sus propuestas
  // (objetivos, cambios de rutina) que se aplican (solo los de la última semana cerrada) o descartan; un cambio de rutina
  // aceptado se escribe en hevy y desde entonces se ve (y se reintenta) en su tarjeta. mientras su ordenador trabaja
  // (también tras enviar la evaluación: aún pueden llegar propuestas), el estado se sondea solo
  import { invalidate } from '$app/navigation';
  import { NUTRITION_ERRORS, ROUTINE_ERRORS, type AgentError, type WeeklyProposalView, type WeeklyStatusResponse } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode } from '$lib/api';
  import { AGENT_ERROR_TEXT, AGENT_POLL_MS, aiLabel } from '$lib/agent';
  import { grams, kcal } from '$lib/nutrition';
  import { ANCHOR_LABELS, currentWeek, METRICS_DEPENDENCY, shiftWeek, TARGET_ISSUE_LABELS, targetIssues, WEEK_PARAM } from '$lib/metrics';
  import { AGENT_SETTINGS_PATH } from '$lib/paths';
  import { routineChangeLines, writingRoutines } from '$lib/routines';
  import RoutineProposal from './RoutineProposal.svelte';

  let { initial, week, readonly }: { initial: WeeklyStatusResponse; week: string; readonly: boolean } = $props();

  const SCORE_MAX = 5;
  const CLOSED_ERROR = 'closed';
  const SEPARATOR = ' · ';
  const STATUS_LABELS = { confirmed: m.weekly_status_confirmed, dismissed: m.weekly_status_dismissed } as const;
  // escribir un cambio de rutina en hevy al aceptarlo
  const ROUTINE_ERROR_TEXT: Readonly<Record<string, () => string>> = {
    [ROUTINE_ERRORS.hevyUnavailable]: m.routine_error_hevy_unavailable,
    [ROUTINE_ERRORS.hevyDisconnected]: m.routine_error_hevy_disconnected,
    [ROUTINE_ERRORS.hevyGate]: m.routine_error_hevy_gate,
    [ROUTINE_ERRORS.writeOff]: m.routine_error_hevy_write_off,
    [NUTRITION_ERRORS.rateLimited]: m.rate_limited,
  };

  // lo de la carga hasta que una acción o el sondeo lo sustituyen (y de nuevo al cambiar de semana)
  let status = $derived(initial);
  let busy = $state(false);
  let errors = $state<string[]>([]);

  const evaluation = $derived(status.evaluation);
  const closedWeek = $derived(week < currentWeek());
  const lastClosedWeek = $derived(week === shiftWeek(currentWeek(), -1));
  const canRequest = $derived(!readonly && closedWeek && status.blocked === null && (!evaluation || evaluation.status === 'failed'));

  $effect(() => {
    if (evaluation?.status !== 'evaluating' && !evaluation?.live) return;
    const timer = setInterval(() => void refresh(), AGENT_POLL_MS);
    return () => clearInterval(timer);
  });

  async function refresh() {
    try {
      status = await api.weekly(week);
    } catch (err) {
      console.error('[weekly] sondeo fallido:', err);
    }
  }

  const errorText = (err: unknown): string[] => {
    const issues = targetIssues(err);
    if (issues.length) return issues.map((issue) => TARGET_ISSUE_LABELS[issue]());
    const code = apiErrorCode(err);
    if (code === CLOSED_ERROR) return [m.weekly_closed()];
    return [(ROUTINE_ERROR_TEXT[code ?? ''] ?? AGENT_ERROR_TEXT[code as AgentError])?.() ?? m.error_generic()];
  };

  // `routine`: la que escribe aceptar un cambio de rutina, cerrada a las otras tarjetas mientras tanto
  async function run(what: string, task: () => Promise<unknown>, { metrics = false, routine = null as string | null } = {}) {
    busy = true;
    errors = [];
    if (routine) writingRoutines.add(routine);
    try {
      await task();
      await refresh();
      if (metrics) await invalidate(METRICS_DEPENDENCY);
    } catch (err) {
      console.error(`[weekly] ${what} fallido:`, err);
      errors = errorText(err);
      // decidida o cambiada mientras se miraba, o un cambio de rutina aceptado que hevy no recibió: la versión de ahora
      const code = apiErrorCode(err) ?? '';
      if (code === CLOSED_ERROR || code in ROUTINE_ERROR_TEXT) await refresh();
    } finally {
      busy = false;
      if (routine) writingRoutines.delete(routine);
    }
  }

  // antes → después frente a la copia guardada de la rutina
  const changes = ({ payload: p, before }: Extract<WeeklyProposalView, { kind: 'routine_change' }>): string[] => [
    ...routineChangeLines({ weightKg: p.weightKg, repMin: p.repMin, repMax: p.repMax, restSeconds: p.restSeconds ?? null }, before),
    // las de antes de la escritura en hevy podían cambiar el número de series
    ...(typeof p.sets === 'number' ? [m.weekly_routine_sets({ sets: p.sets })] : []),
  ];
</script>

<section class="card">
  <h2>{m.weekly_title()}</h2>
  <p class="muted small">{m.weekly_body()}</p>

  {#if status.blocked}
    <p class="muted small">{m.weekly_setup()} <a href={AGENT_SETTINGS_PATH}>{m.estimate_settings_link()}</a></p>
  {/if}
  {#if status.scheduled && !readonly}
    <label class="check">
      <input type="checkbox" checked={status.standing} disabled={busy} onchange={(event) => run('petición fija', () => api.setWeeklyStanding(event.currentTarget.checked))} />
      {m.weekly_standing()}
    </label>
  {/if}

  {#if !closedWeek}
    <p class="muted small">{m.weekly_open()} <a href={`?${WEEK_PARAM}=${shiftWeek(week, -1)}`}>{m.weekly_last_week()}</a></p>
  {:else if evaluation?.status === 'evaluating'}
    <p role="status">{m.weekly_waiting()}</p>
  {:else if evaluation?.status === 'failed'}
    <p class="notice">{m.weekly_failed()}</p>
  {/if}
  {#if canRequest}
    <div class="row">
      <button type="button" class="button" disabled={busy} onclick={() => run('petición', () => api.requestWeekly(week))}>{evaluation ? m.weekly_retry() : m.weekly_request()}</button>
    </div>
  {/if}

  {#if evaluation?.status === 'done' && evaluation.evaluation}
    {@const review = evaluation.evaluation}
    <article class="review">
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

      {#each evaluation.proposals as proposal (proposal.id)}
        {#if proposal.kind === 'routine_change' && proposal.writeback}
          <RoutineProposal proposal={proposal.writeback} {readonly} onchange={refresh} />
        {:else}
          <article class="proposal">
            {#if proposal.kind === 'targets'}
              <h4>{m.weekly_proposal_targets()}</h4>
              <p>
                <strong>{kcal(proposal.payload.kcal)}</strong> · {m.macro_protein()} {grams(proposal.payload.proteinG)} · {m.macro_carbs()}
                {grams(proposal.payload.carbsG)} · {m.macro_fat()} {grams(proposal.payload.fatG)}
              </p>
            {:else}
              <h4>{m.weekly_proposal_routine({ exercise: proposal.payload.exerciseTitle ?? proposal.payload.exerciseId, routine: proposal.payload.routineTitle ?? proposal.payload.routineId })}</h4>
              {#each changes(proposal) as line (line)}<p>{line}</p>{/each}
              <p class="muted small">{m.weekly_routine_note()}</p>
            {/if}
            <p class="muted small"><q>{proposal.payload.reason}</q></p>
            {#if proposal.status !== 'proposed'}
              <span class="badge neutral">{STATUS_LABELS[proposal.status]()}</span>
            {:else if !readonly}
              <div class="row">
                {#if lastClosedWeek}
                  <button
                    type="button"
                    class="button"
                    disabled={busy || (proposal.kind === 'routine_change' && writingRoutines.has(proposal.payload.routineId))}
                    onclick={() =>
                      run('confirmación', () => api.confirmWeeklyProposal(proposal.id, { updatedAt: proposal.updatedAt }), {
                        metrics: proposal.kind === 'targets',
                        routine: proposal.kind === 'routine_change' ? proposal.payload.routineId : null,
                      })}
                  >
                    {proposal.kind === 'targets' ? m.weekly_apply_targets() : m.routine_apply()}
                  </button>
                {/if}
                <button type="button" class="button secondary" disabled={busy} onclick={() => run('descarte', () => api.dismissWeeklyProposal(proposal.id, { updatedAt: proposal.updatedAt }))}>
                  {m.weekly_dismiss()}
                </button>
              </div>
            {/if}
          </article>
        {/if}
      {/each}

      {#if evaluation.ai}<p class="muted small">{aiLabel(evaluation.ai)}</p>{/if}
      {#if evaluation.reported}
        <p class="muted small">{m.weekly_reported()}</p>
      {:else if !readonly}
        <div class="row">
          <button type="button" class="button secondary" disabled={busy} onclick={() => run('informe', () => api.reportWeekly(evaluation.id))}>{m.weekly_report()}</button>
        </div>
      {/if}
    </article>
  {/if}
  {#each errors as error (error)}<p class="error" role="alert">{error}</p>{/each}
</section>

<style>
  .review,
  .proposal {
    display: grid;
    gap: var(--sp-2);
  }
  .proposal {
    padding: var(--sp-3);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .summary {
    white-space: pre-line;
  }
  h3 {
    margin: var(--sp-2) 0 0;
    font-size: 0.9rem;
  }
  h4 {
    margin: 0;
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
  .badge {
    justify-self: start;
  }
  .split {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--sp-4);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .check {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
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
