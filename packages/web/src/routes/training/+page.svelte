<script lang="ts">
  // /training: las métricas de la semana calculadas en código sobre los entrenos de hevy (resumen y descarga, series
  // por músculo contra los umbrales de rp, la próxima sesión por doble progresión, récords y e1rm), los cambios de
  // rutina que propone la doble progresión (se aplican en hevy a petición) y los entrenos sincronizados, solo lectura
  // (las series se registran en hevy) con su enlace y su evaluación con ia. mientras alguna se evalúa sin esperar al
  // titular (y con lo que pide para trabajar), su estado se sondea cada vez más despacio: el feed de cada run, que avisa
  // al cerrarse, es lo rápido
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { HEVY_SETTINGS_PATH } from '$lib/paths';
  import { decimal } from '$lib/nutrition';
  import { METRICS_DEPENDENCY, MUSCLE_LABELS, percent, PR_LABELS, progressionText, signed, ZONE_LABELS } from '$lib/metrics';
  import { invalidate } from '$app/navigation';
  import { api } from '$lib/api';
  import { AGENT_POLL_MS, backoff, poll } from '$lib/agent';
  import RoutineProposal from '$lib/components/metrics/RoutineProposal.svelte';
  import WorkoutReview from '$lib/components/metrics/WorkoutReview.svelte';
  import WorkoutReviews from '$lib/components/metrics/WorkoutReviews.svelte';
  import WeekNav from '$lib/components/metrics/WeekNav.svelte';
  import Sparkline from '$lib/components/metrics/Sparkline.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const DATE_FORMAT: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
  const MS_PER_MINUTE = 60_000;
  const dateTime = new Intl.DateTimeFormat(getLocale(), DATE_FORMAT);
  const exercises = new Intl.ListFormat(getLocale(), { style: 'narrow', type: 'unit' });

  const fields = $derived(data.bundle?.fields ?? null);
  const week = $derived(fields?.training?.value ?? null);
  const volume = $derived(fields?.volume.map((f) => f.value) ?? []);
  const progression = $derived(fields?.progression.map((f) => f.value) ?? []);
  const records = $derived(fields?.prs.map((f) => f.value) ?? []);
  const lifts = $derived(fields?.exercises.map((f) => f.value).filter((e) => e.bestE1rmKg !== null) ?? []);
  const quality = $derived(fields?.quality?.value ?? null);
  // la barra llega al mrv (o a las series, si lo pasan)
  const fill = (sets: number, mrv: number) => `${Math.min(100, (sets / Math.max(mrv, sets, 1)) * 100)}%`;

  // lo de la carga hasta que una acción o el sondeo lo sustituyen
  let reviews = $derived(data.reviews);
  const reviewOf = $derived(new Map((reviews?.evaluations ?? []).map((evaluation) => [evaluation.workoutId, evaluation])));

  const polling = $derived(reviews?.blocked === null && reviews.evaluations.some((evaluation) => evaluation.status === 'evaluating' && !evaluation.question));

  $effect(() => {
    if (!polling) return;
    let wait = AGENT_POLL_MS;
    return poll(async () => {
      await refreshReviews();
      return (wait = backoff(wait));
    }, AGENT_POLL_MS);
  });

  async function refreshReviews() {
    try {
      reviews = await api.workoutEvaluations();
    } catch (err) {
      console.error('[training] sondeo de evaluaciones fallido:', err);
    }
  }
</script>

<svelte:head><title>{m.tab_training()} · {m.app_name()}</title></svelte:head>

<h1>{m.tab_training()}</h1>

{#if data.workouts === null}
  <p class="muted">{m.training_connect()} <a href={HEVY_SETTINGS_PATH}>{m.hevy_connect()}</a></p>
{:else}
  <WeekNav week={data.week} />

  {#if week && week.workouts > 0}
    <section class="card">
      <h2>{m.training_week_title()}</h2>
      <dl class="stats">
        <div><dt class="muted">{m.training_stat_workouts()}</dt><dd>{week.workouts}</dd></div>
        <div><dt class="muted">{m.training_stat_sets()}</dt><dd>{week.workingSets}</dd></div>
        <div><dt class="muted">{m.training_stat_minutes()}</dt><dd>{week.minutes}</dd></div>
      </dl>
      {#if week.baselineWorkouts !== null}<p class="muted small">{m.training_baseline({ value: decimal(week.baselineWorkouts) })}</p>{/if}
      {#if fields?.deload?.value.deload && fields.deload.value.ratio !== null}<p class="notice">{m.training_deload({ pct: percent(fields.deload.value.ratio) })}</p>{/if}
      {#if quality && (quality.setsMissingRpe || quality.probableWarmups)}
        <p class="muted small">{m.training_quality({ rpe: quality.setsMissingRpe, warmups: quality.probableWarmups })}</p>
      {/if}
    </section>
  {:else if data.bundle}
    <p class="muted">{m.training_no_data()}</p>
  {/if}

  {#if volume.some((v) => v.sets > 0)}
    <section class="card">
      <h2>{m.training_volume_title()}</h2>
      <ul class="rows">
        {#each volume as v (v.muscle)}
          <li class="volume">
            <span>{MUSCLE_LABELS[v.muscle]()}</span>
            <span class="bar" title={ZONE_LABELS[v.zone]()}><span class="fill {v.zone}" style:width={fill(v.sets, v.landmarks.mrv)}></span></span>
            <span class="muted small">{m.training_sets_value({ sets: decimal(v.sets) })} · {ZONE_LABELS[v.zone]()}</span>
          </li>
        {/each}
      </ul>
      <p class="muted small">{m.training_volume_hint()}</p>
    </section>
  {/if}

  {#if progression.length}
    <section class="card">
      <h2>{m.training_progression_title()}</h2>
      <ul class="rows">
        {#each progression as p (p.templateId)}
          <li class="split">
            <span>{p.title} <span class="muted small nowrap">{m.training_rep_range({ min: p.repMin, max: p.repMax })}</span></span>
            <span class="badge" class:neutral={p.status === 'hold'}>{progressionText(p)}</span>
          </li>
        {/each}
      </ul>
      <p class="muted small">{m.training_progression_hint()}</p>
    </section>
  {/if}

  {#if data.proposals.length}
    <section class="card">
      <h2>{m.routine_proposals_title()}</h2>
      <p class="muted small">{m.routine_proposals_hint()}</p>
      <ul>
        {#each data.proposals as proposal (proposal.id)}
          <li><RoutineProposal {proposal} readonly={data.readonly} onchange={() => invalidate(METRICS_DEPENDENCY)} /></li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if records.length}
    <section class="card">
      <h2>{m.training_prs_title()}</h2>
      <ul class="rows">
        {#each records as pr (`${pr.templateId}-${pr.date}`)}
          <li class="split">
            <span>
              {pr.title}
              <span class="muted small">{m.training_pr_value({ kg: decimal(pr.e1rmKg) })}{#if pr.jumpPct !== null} · {m.training_pr_jump({ pct: decimal(pr.jumpPct) })}{/if}</span>
            </span>
            <span class="badge" class:neutral={pr.status !== 'confirmed'}>{PR_LABELS[pr.status]()}</span>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if lifts.length}
    <section class="card">
      <h2>{m.training_e1rm_title()}</h2>
      <ul class="rows">
        {#each lifts as lift (lift.templateId)}
          <li class="lift">
            <span>{lift.title}</span>
            <Sparkline values={lift.points.map((p) => p.e1rmKg)} label={lift.title} />
            <span class="value">
              <strong>{m.weight_value({ kg: decimal(lift.bestE1rmKg ?? 0) })}</strong>
              {#if lift.trendKgPerWeek !== null}<span class="muted small">{m.training_trend({ kg: signed(lift.trendKgPerWeek) })}</span>{/if}
            </span>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if data.workouts.length === 0}
    <p class="muted">{m.training_empty()}</p>
  {:else}
    <h2 class="section">{m.training_workouts_title()}</h2>
    <p class="muted">{m.training_readonly()}</p>
    {#if reviews}<WorkoutReviews {reviews} readonly={data.readonly} onchange={refreshReviews} />{/if}
    <ul class="workouts">
      {#each data.workouts as workout (workout.id)}
        <li class="card">
          <div class="split">
            <strong>{workout.title}</strong>
            {#if !data.demo}<a href={workout.url} target="_blank" rel="noopener noreferrer">{m.training_open_in_hevy()}</a>{/if}
          </div>
          <p class="muted">
            {dateTime.format(workout.startTime)} · {m.training_minutes({ minutes: Math.round((workout.endTime - workout.startTime) / MS_PER_MINUTE) })}
          </p>
          {#if workout.exercises.length}<p>{exercises.format(workout.exercises)}</p>{/if}
          {#if reviews}
            <WorkoutReview workoutId={workout.id} evaluation={reviewOf.get(workout.id) ?? null} blocked={reviews.blocked} readonly={data.readonly} onchange={refreshReviews} />
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
{/if}

<p class="muted">{m.app_tagline()}</p>

<style>
  ul {
    display: grid;
    gap: var(--sp-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .rows {
    gap: var(--sp-2);
  }
  .split {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--sp-4);
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--sp-2);
  }
  .stats dd {
    font-size: 1.4rem;
    font-weight: 600;
  }
  .small {
    font-size: 0.85rem;
  }
  .nowrap {
    white-space: nowrap;
  }
  .section {
    font-size: 1rem;
  }
  .volume {
    display: grid;
    grid-template-columns: 7.5em 1fr;
    align-items: center;
    column-gap: var(--sp-3);
  }
  .volume .small {
    grid-column: 2;
  }
  .bar {
    height: 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--muted) 16%, transparent);
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    border-radius: inherit;
  }
  .fill.under {
    background: var(--danger);
  }
  .fill.maintenance {
    background: var(--muted);
  }
  .fill.productive {
    background: var(--accent);
  }
  .fill.high {
    background: var(--warn-bg);
  }
  .fill.over {
    background: var(--danger);
  }
  .lift {
    display: grid;
    grid-template-columns: 1fr auto auto;
    align-items: center;
    gap: var(--sp-3);
  }
  .value {
    display: grid;
    justify-items: end;
  }
</style>
