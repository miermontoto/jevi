<script lang="ts">
  // /training/exercise?id=: un ejercicio desde la primera vez: su 1rm estimado en el tiempo, lo que toca en la próxima
  // sesión, sus récords y cada sesión con sus series
  import { addDays } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { progressionText, signed } from '$lib/metrics';
  import { decimal, today } from '$lib/nutrition';
  import { EXERCISES_PATH, workoutHref } from '$lib/paths';
  import { SET_KIND_LABELS, setText } from '$lib/sets';
  import { e1rmPoints, numberSets } from '$lib/training';
  import TrendLine from '$lib/components/charts/TrendLine.svelte';
  import RecordList from '$lib/components/training/RecordList.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const PAGE = 10;
  const RECORDS_SHOWN = 5;
  const MIN_POINTS = 2;
  const PCT = 100;
  const CHART_HEIGHT = 200;
  const RANGES = [
    { days: 91, label: m.exercise_range_quarter },
    { days: 365, label: m.exercise_range_year },
    { days: null, label: m.exercise_range_all },
  ];
  const DATE = new Intl.DateTimeFormat(getLocale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const AXIS = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const midnight = (date: string) => Date.parse(`${date}T00:00:00Z`);

  const exercise = $derived(data.exercise);
  // los periodos con algo que dibujar; si solo lo tiene el entero, sin selector
  const ranges = $derived(
    RANGES.map((range) => ({ ...range, points: e1rmPoints(exercise.sessions, range.days === null ? null : addDays(today(), -range.days)) })).filter((range) => range.points.length >= MIN_POINTS),
  );
  let days = $state<number | null>(null);
  const range = $derived(ranges.find((r) => r.days === days) ?? ranges.at(-1) ?? null);

  const rated = $derived(exercise.sessions.filter((session) => session.bestE1rmKg !== null));
  const change = $derived(rated[0]?.bestE1rmKg && rated[1]?.bestE1rmKg ? ((rated[0].bestE1rmKg - rated[1].bestE1rmKg) / rated[1].bestE1rmKg) * PCT : null);
  const records = $derived(exercise.records.filter((pr) => pr.status !== 'rejected'));
  // otro ejercicio empieza por su primera página
  let shown = $derived(exercise.templateId ? PAGE : 0);
</script>

<svelte:head><title>{exercise.title} · {m.app_name()}</title></svelte:head>

<a class="back" href={EXERCISES_PATH}>‹ {m.training_tab_exercises()}</a>
<header>
  <h1>{exercise.title}</h1>
  <p class="muted">{m.exercise_sessions({ count: exercise.sessions.length })}</p>
</header>

<div class="dashboard">
  <div class="column">
    {#if exercise.bestE1rmKg !== null}
      <section class="card">
        <dl>
          <div><dt class="muted small">{m.exercise_best()}</dt><dd><span class="num big">{decimal(exercise.bestE1rmKg)}</span> <span class="muted">kg</span></dd></div>
          {#if rated[0]?.bestE1rmKg}
            <div>
              <dt class="muted small">{m.exercise_latest()}</dt>
              <dd><span class="num big">{decimal(rated[0].bestE1rmKg)}</span> <span class="muted">kg</span></dd>
              {#if change !== null}<dd class="muted small">{m.exercise_change({ pct: signed(change) })}</dd>{/if}
            </div>
          {/if}
        </dl>
        {#if range}
          {#if ranges.length > 1}
            <div class="ranges" role="group" aria-label={m.exercise_range_label()}>
              {#each ranges as option (option.days)}<button type="button" aria-pressed={option.days === range.days} onclick={() => (days = option.days)}>{option.label()}</button>{/each}
            </div>
          {/if}
          <TrendLine points={range.points} label={m.training_e1rm_chart({ exercise: exercise.title })} format={decimal} formatDate={(date) => AXIS.format(midnight(date))} height={CHART_HEIGHT} />
        {/if}
      </section>
    {/if}
    {#if exercise.progression}
      <section class="card">
        <div class="card-head"><h2>{m.exercise_next_title()}</h2><span class="muted small">{m.training_rep_range({ min: exercise.progression.repMin, max: exercise.progression.repMax })}</span></div>
        {#if exercise.progression.status === 'hold'}<p>{m.exercise_keep_load()}</p>{/if}
        <p class:muted={exercise.progression.status === 'hold'}>{progressionText(exercise.progression)}</p>
      </section>
    {/if}
    {#if exercise.bestE1rmKg !== null}
      <section class="card">
        <h2>{m.training_prs_title()}</h2>
        {#if records.length}<RecordList records={records.slice(0, RECORDS_SHOWN)} />{:else}<p class="muted">{m.exercise_records_empty()}</p>{/if}
        {#if records.length > RECORDS_SHOWN}
          <details>
            <summary>{m.today_next_more({ count: records.length - RECORDS_SHOWN })}</summary>
            <RecordList records={records.slice(RECORDS_SHOWN)} />
          </details>
        {/if}
      </section>
    {/if}
  </div>
  <div class="column">
    <section class="card">
      <h2>{m.exercise_history_title()}</h2>
      <ol>
        {#each exercise.sessions.slice(0, shown) as session, i (i)}
          <li>
            <a href={workoutHref(session.workoutId)}>
              <span class="what"><strong>{DATE.format(midnight(session.date))}</strong><span class="muted small">{session.workoutTitle}</span></span>
              {#if session.bestE1rmKg !== null}<span class="num">{m.weight_value({ kg: decimal(session.bestE1rmKg) })}</span>{/if}
            </a>
            <ul>
              {#each numberSets(session.sets) as { set, number, kind } (set.index)}
                <li class:aside={number === null}>
                  {#if kind}<abbr title={SET_KIND_LABELS[kind].long()}>{SET_KIND_LABELS[kind].short()}</abbr>{/if}
                  {setText(set, exercise.type)}{#if set.rpe !== null}<span class="muted">{' '}@{decimal(set.rpe)}</span>{/if}
                </li>
              {/each}
            </ul>
          </li>
        {/each}
      </ol>
      {#if exercise.sessions.length > shown}<button type="button" class="button secondary" onclick={() => (shown += PAGE)}>{m.list_more()}</button>{/if}
    </section>
  </div>
</div>

<style>
  .back {
    justify-self: start;
    text-decoration: none;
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
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-3);
  }
  .ranges {
    display: flex;
    gap: var(--sp-1);
  }
  .ranges button {
    min-height: var(--touch);
    padding: 0 var(--sp-4);
    border: 0;
    border-radius: 999px;
    background: none;
    color: var(--muted);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }
  .ranges button[aria-pressed='true'] {
    background: var(--raised);
    color: var(--text);
  }
  summary {
    min-height: var(--touch);
    align-content: center;
    color: var(--accent);
    font-weight: 500;
    cursor: pointer;
  }
  ol,
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  ol {
    display: grid;
  }
  ol > li {
    display: grid;
    gap: var(--sp-2);
    padding-block: var(--sp-3);
  }
  ol > li + li {
    border-top: 1px solid var(--rule);
  }
  ol > li:first-child {
    padding-top: 0;
  }
  a {
    text-decoration: none;
  }
  li a {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--sp-3);
    color: inherit;
  }
  li a:hover strong {
    color: var(--accent);
  }
  .what {
    display: grid;
    min-width: 0;
  }
  a .num {
    font-size: 1.35rem;
    white-space: nowrap;
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-1);
  }
  ul li {
    padding: 2px var(--sp-2);
    border-radius: var(--radius);
    background: var(--raised);
    font-size: 0.875rem;
    white-space: nowrap;
  }
  .aside,
  abbr {
    color: var(--muted);
    text-decoration: none;
  }
  @media (min-width: 900px) {
    .dashboard {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
