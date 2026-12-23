<script lang="ts">
  // /training: la semana de un vistazo (días, cifras, descarga), sus entrenos, lo que toca subir, los cambios de rutina
  // que propone la doble progresión (se aplican en hevy a petición), los récords y las series por músculo. las métricas
  // salen de código sobre los entrenos de hevy; las series se registran en hevy
  import { invalidate } from '$app/navigation';
  import { addDays } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { currentWeek, METRICS_DEPENDENCY, percent } from '$lib/metrics';
  import { dateOfStart, today } from '$lib/nutrition';
  import { readyToProgress, trainedWeek } from '$lib/today';
  import HealthConsent from '$lib/components/HealthConsent.svelte';
  import RoutineProposal from '$lib/components/metrics/RoutineProposal.svelte';
  import WeekNav from '$lib/components/metrics/WeekNav.svelte';
  import NextLoads from '$lib/components/today/NextLoads.svelte';
  import RecordList from '$lib/components/training/RecordList.svelte';
  import VolumeBars from '$lib/components/training/VolumeBars.svelte';
  import WeekSummary from '$lib/components/training/WeekSummary.svelte';
  import WorkoutList from '$lib/components/training/WorkoutList.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const WEEK = [0, 1, 2, 3, 4, 5, 6];
  const fields = $derived(data.bundle?.fields ?? null);
  const days = $derived(
    trainedWeek(
      WEEK.map((offset) => addDays(data.week, offset)),
      data.workouts.map((workout) => dateOfStart(workout.startTime)),
      today(),
    ),
  );
  const current = $derived(data.week === currentWeek());
  const progression = $derived(fields?.progression.map((f) => f.value) ?? []);
  const records = $derived(fields?.prs.map((f) => f.value).filter((pr) => pr.status !== 'rejected') ?? []);
  const volume = $derived(fields?.volume.map((f) => f.value) ?? []);
  const deload = $derived(fields?.deload?.value ?? null);
  const quality = $derived(fields?.quality?.value ?? null);
  const reviewed = $derived(new Set(data.reviews?.evaluations.filter((e) => e.status === 'done').map((e) => e.workoutId)));
</script>

<svelte:head><title>{m.tab_training()} · {m.app_name()}</title></svelte:head>

{#if fields}
  <WeekNav week={data.week} />
  <div class="dashboard">
    <div class="column">
      <section class="card">
        <h2>{m.training_week_title()}</h2>
        <WeekSummary {days} training={fields.training?.value ?? null} />
        {#if deload?.deload && deload.ratio !== null}<p class="notice">{m.training_deload({ pct: percent(deload.ratio) })}</p>{/if}
        {#if quality && (quality.setsMissingRpe || quality.probableWarmups)}
          <p class="muted small">{m.training_quality({ rpe: quality.setsMissingRpe, warmups: quality.probableWarmups })}</p>
        {/if}
      </section>
      <section class="card">
        <h2>{m.training_week_workouts()}</h2>
        {#if data.workouts.length}<WorkoutList workouts={data.workouts} {reviewed} />{:else}<p class="muted">{m.training_no_data()}</p>{/if}
      </section>
      {#if records.length}
        <section class="card">
          <h2>{m.training_prs_title()}</h2>
          <RecordList {records} named />
        </section>
      {/if}
    </div>
    <div class="column">
      {#if current && progression.length}<NextLoads ready={readyToProgress(progression)} holds={progression.filter((p) => p.status === 'hold')} />{/if}
      {#if current && data.proposals.length}
        <section class="card">
          <h2>{m.routine_proposals_title()}</h2>
          {#each data.proposals as proposal (proposal.id)}
            <RoutineProposal {proposal} readonly={data.readonly} onchange={() => invalidate(METRICS_DEPENDENCY)} />
          {/each}
        </section>
      {/if}
      {#if volume.some((v) => v.sets > 0)}<VolumeBars {volume} />{/if}
    </div>
  </div>
{:else}
  <p>{m.health_consent_needed()}</p>
  <HealthConsent readonly={data.readonly} />
{/if}

<style>
  .dashboard,
  .column {
    display: grid;
    align-content: start;
    gap: var(--sp-4);
    min-width: 0;
  }
  @media (min-width: 900px) {
    .dashboard {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
