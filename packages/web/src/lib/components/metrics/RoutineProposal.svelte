<script lang="ts">
  // un cambio propuesto sobre un ejercicio de una rutina de hevy (j6a): antes → después, su evidencia (las sesiones de
  // la doble progresión o el motivo del agente), su estado y, mientras está propuesto, aplicarlo en hevy o descartarlo
  // en la versión vista. sin edición de series: se registran en hevy
  import {
    AGENT_ERRORS,
    NUTRITION_ERRORS,
    ROUTINE_ERRORS,
    type RoutineChange,
    type RoutineEvidenceSet,
    type RoutineFailure,
    type RoutineProposalStatus,
    type RoutineProposalView,
  } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { api, apiErrorCode } from '$lib/api';
  import { decimal } from '$lib/nutrition';

  let { proposal, readonly, onchange }: { proposal: RoutineProposalView; readonly: boolean; onchange?: () => Promise<void> | void } = $props();

  const SEPARATOR = ' · ';
  const DATE = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const FAILURE_LABELS: Record<RoutineFailure, () => string> = {
    rejected: m.routine_failure_rejected,
    not_landed: m.routine_failure_not_landed,
    shape: m.routine_failure_shape,
    unsupported: m.routine_failure_unsupported,
    unverified: m.routine_failure_unverified,
  };
  const STATUS_LABELS: Record<Exclude<RoutineProposalStatus, 'proposed'>, () => string> = {
    applied: m.routine_status_applied,
    superseded: m.routine_status_superseded,
    dismissed: m.weekly_status_dismissed,
    failed: m.routine_status_failed,
  };
  const ERROR_LABELS: Readonly<Record<string, () => string>> = {
    [AGENT_ERRORS.closed]: m.weekly_closed,
    [NUTRITION_ERRORS.rateLimited]: m.rate_limited,
    [ROUTINE_ERRORS.hevyUnavailable]: m.routine_error_hevy_unavailable,
    [ROUTINE_ERRORS.hevyDisconnected]: m.routine_error_hevy_disconnected,
    [ROUTINE_ERRORS.hevyGate]: m.routine_error_hevy_gate,
    [ROUTINE_ERRORS.writeOff]: m.routine_error_hevy_write_off,
  };

  // lo de la carga hasta que una acción lo sustituye
  let current = $derived(proposal);
  let busy = $state(false);
  let error = $state<string | null>(null);

  const weight = (kg: number | null) => (kg === null ? m.routine_unknown() : m.weight_value({ kg: decimal(kg) }));
  const reps = (c: RoutineChange) => (c.repMin === null && c.repMax === null ? m.routine_unknown() : m.training_rep_range({ min: c.repMin ?? c.repMax ?? 0, max: c.repMax ?? c.repMin ?? 0 }));
  const rest = (seconds: number | null) => (seconds === null ? m.routine_unknown() : m.routine_rest_value({ seconds }));
  // una línea por lo que cambia: el peso, el rango (con el valor de antes donde el cambio no lo fija) y el descanso
  const lines = $derived.by(() => {
    const { change, before } = current;
    const after = { ...change, repMin: change.repMin ?? before.repMin, repMax: change.repMax ?? before.repMax };
    return [
      ...(change.weightKg === null ? [] : [m.routine_change({ label: m.routine_weight(), before: weight(before.weightKg), after: weight(change.weightKg) })]),
      ...(change.repMin === null && change.repMax === null ? [] : [m.routine_change({ label: m.routine_reps(), before: reps(before), after: reps(after) })]),
      ...(change.restSeconds === null ? [] : [m.routine_change({ label: m.routine_rest(), before: rest(before.restSeconds), after: rest(change.restSeconds) })]),
    ];
  });
  const setText = (set: RoutineEvidenceSet) =>
    m.routine_evidence_set({ load: set.weightKg === null ? m.routine_bodyweight() : m.weight_value({ kg: decimal(set.weightKg) }), reps: set.reps ?? m.routine_unknown(), rpe: set.rpe === null ? m.routine_unknown() : decimal(set.rpe) });
  const status = $derived(
    current.status === 'proposed' ? null : [STATUS_LABELS[current.status](), ...(current.failure ? [FAILURE_LABELS[current.failure]()] : [])].join(SEPARATOR),
  );

  async function decide(what: string, task: () => Promise<RoutineProposalView>) {
    busy = true;
    error = null;
    try {
      current = await task();
      await onchange?.();
    } catch (err) {
      console.error(`[routines] ${what} fallido:`, err);
      const code = apiErrorCode(err);
      error = (code && ERROR_LABELS[code]?.()) ?? m.error_generic();
      if (code === AGENT_ERRORS.closed) await onchange?.();
    } finally {
      busy = false;
    }
  }
</script>

<article class="proposal">
  <div class="split">
    <h4>{m.weekly_proposal_routine({ exercise: current.exerciseTitle ?? current.exerciseId, routine: current.routineTitle ?? current.routineId })}</h4>
    <a class="small" href={current.url} target="_blank" rel="noopener noreferrer">{m.training_open_in_hevy()}</a>
  </div>
  {#each lines as line (line)}<p>{line}</p>{/each}
  {#if current.evidence.kind === 'progression'}
    <p class="muted small">{m.routine_evidence()}</p>
    <ul class="muted small">
      {#each current.evidence.sessions as session (session.date)}
        <li>{m.routine_evidence_session({ date: DATE.format(Date.parse(session.date)), sets: session.sets.map(setText).join(SEPARATOR) })}</li>
      {/each}
    </ul>
  {:else}
    <p class="muted small"><q>{current.evidence.reason}</q></p>
  {/if}
  {#if status}
    <span class="badge" class:neutral={current.status !== 'applied'}>{status}</span>
  {:else if !readonly}
    <div class="row">
      <button type="button" class="button" disabled={busy} onclick={() => decide('aplicación', () => api.applyRoutineProposal(current.id, { updatedAt: current.updatedAt }))}>
        {m.routine_apply()}
      </button>
      <button type="button" class="button secondary" disabled={busy} onclick={() => decide('descarte', () => api.dismissRoutineProposal(current.id, { updatedAt: current.updatedAt }))}>
        {m.weekly_dismiss()}
      </button>
    </div>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</article>

<style>
  .proposal {
    display: grid;
    gap: var(--sp-2);
    padding: var(--sp-3);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  h4 {
    margin: 0;
    font-size: 0.9rem;
  }
  p,
  ul {
    margin: 0;
  }
  ul {
    padding-left: var(--sp-4);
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
  .badge {
    justify-self: start;
  }
  .small {
    font-size: 0.85rem;
  }
</style>
