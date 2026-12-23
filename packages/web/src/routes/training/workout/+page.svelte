<script lang="ts">
  // /training/workout?id=: un entreno con sus ejercicios (cada serie, su mejor 1rm estimado frente a la vez anterior y
  // el récord que hizo), las series por músculo y su evaluación con ia. mientras el ordenador del titular la escribe
  // sin esperarle, su estado se sondea cada vez más despacio: el feed del run, que avisa al cerrarse, es lo rápido
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import Trophy from '@lucide/svelte/icons/trophy';
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { api } from '$lib/api';
  import { AGENT_POLL_MS, backoff, poll } from '$lib/agent';
  import { MUSCLE_LABELS, PR_LABELS, signed } from '$lib/metrics';
  import { decimal } from '$lib/nutrition';
  import { exerciseHref, WORKOUTS_PATH } from '$lib/paths';
  import WorkoutReview from '$lib/components/metrics/WorkoutReview.svelte';
  import WorkoutReviews from '$lib/components/metrics/WorkoutReviews.svelte';
  import SetTable from '$lib/components/training/SetTable.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const SEPARATOR = ' · ';
  const START = new Intl.DateTimeFormat(getLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  const info = $derived(data.fields.workout?.value ?? null);
  const exercises = $derived(data.fields.exercises.map((f) => f.value));
  const volume = $derived(data.fields.volume.map((f) => f.value).sort((a, b) => b.sets - a.sets));
  const records = $derived(new Map(data.fields.prs.map((f) => f.value).filter((pr) => pr.status !== 'rejected').map((pr) => [pr.templateId, pr])));
  const stats = $derived([
    { label: m.training_tab_exercises(), value: info?.exercises ?? 0 },
    { label: m.training_stat_sets(), value: info?.workingSets ?? 0 },
    { label: m.training_stat_minutes(), value: info?.durationMin ?? 0 },
  ]);

  // lo de la carga hasta que una acción o el sondeo lo sustituyen
  let reviews = $derived(data.reviews);
  const evaluation = $derived(reviews.evaluations[0] ?? null);
  const polling = $derived(reviews.blocked === null && evaluation?.status === 'evaluating' && !evaluation.question);

  $effect(() => {
    if (!polling) return;
    let wait = AGENT_POLL_MS;
    return poll(async () => {
      await refresh();
      return (wait = backoff(wait));
    }, AGENT_POLL_MS);
  });

  async function refresh() {
    const { id } = data.workout;
    try {
      const fresh = await api.workoutEvaluations(id);
      if (id === data.workout.id) reviews = fresh;
    } catch (err) {
      console.error('[training] sondeo de la evaluación fallido:', err);
    }
  }
</script>

<svelte:head><title>{data.workout.title} · {m.app_name()}</title></svelte:head>

<a class="back" href={WORKOUTS_PATH}>‹ {m.training_tab_workouts()}</a>
<header>
  <h1>{data.workout.title}</h1>
  <p class="muted">{START.format(data.workout.startTime)}</p>
</header>

<div class="dashboard">
  <div class="column">
    <section class="card">
      <dl>
        {#each stats as stat (stat.label)}
          <div><dd class="num">{decimal(stat.value)}</dd><dt class="muted small">{stat.label}</dt></div>
        {/each}
      </dl>
      {#if !data.demo}<a class="button secondary" href={data.workout.url} target="_blank" rel="noopener noreferrer">{m.training_open_in_hevy()}<ExternalLink size={16} aria-hidden="true" /></a>{/if}
    </section>
    {#each exercises as exercise, i (i)}
      {@const pr = records.get(exercise.templateId)}
      <section class="card exercise">
        <div class="card-head">
          <h2><a href={exerciseHref(exercise.templateId)}>{exercise.title}</a></h2>
          {#if pr}<span class="badge" class:neutral={pr.status !== 'confirmed'} title={PR_LABELS[pr.status]()}><Trophy size={13} aria-hidden="true" /> {m.pr_short()}</span>{/if}
        </div>
        {#if exercise.bestE1rmKg !== null}
          <p class="muted small">
            {[m.training_pr_value({ kg: decimal(exercise.bestE1rmKg) }), ...(exercise.deltaPct === null ? [] : [m.exercise_change({ pct: signed(exercise.deltaPct) })])].join(SEPARATOR)}
          </p>
        {/if}
        {#if exercise.sets.length}<SetTable sets={exercise.sets} type={exercise.type} />{:else}<p class="muted">{m.workout_no_sets()}</p>{/if}
      </section>
    {/each}
  </div>
  <div class="column">
    {#if volume.length}
      <section class="card">
        <h2>{m.training_volume_title()}</h2>
        <ul>
          {#each volume as v (v.muscle)}<li><span>{MUSCLE_LABELS[v.muscle]()}</span><span class="num">{decimal(v.sets)}</span></li>{/each}
        </ul>
      </section>
    {/if}
    <WorkoutReviews {reviews} readonly={data.readonly} onchange={refresh}>
      <WorkoutReview workoutId={data.workout.id} {evaluation} blocked={reviews.blocked} readonly={data.readonly} onchange={refresh} />
    </WorkoutReviews>
  </div>
</div>

<style>
  .back {
    justify-self: start;
    text-decoration: none;
  }
  header p::first-letter {
    text-transform: uppercase;
  }
  .dashboard,
  .column {
    display: grid;
    align-content: start;
    gap: var(--sp-4);
    min-width: 0;
  }
  dl {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--sp-3);
  }
  dl .num {
    font-size: 1.9rem;
  }
  .exercise {
    gap: var(--sp-2);
  }
  h2 a {
    color: inherit;
  }
  h2 a:hover {
    color: var(--accent);
  }
  .badge :global(svg) {
    vertical-align: -2px;
  }
  ul {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-2) var(--sp-5);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  li .num {
    font-size: 1.15rem;
  }
  @media (min-width: 900px) {
    .dashboard {
      grid-template-columns: 3fr 2fr;
    }
  }
</style>
