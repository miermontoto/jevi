<script lang="ts">
  // entrenos en filas (día, título, ejercicios y duración), cada una con su página; una estrella marca los evaluados
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import type { HevyWorkoutSummary } from '@jevi/contracts';
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { workoutHref } from '$lib/paths';

  let { workouts, reviewed }: { workouts: HevyWorkoutSummary[]; reviewed: ReadonlySet<string> } = $props();

  const MS_PER_MINUTE = 60_000;
  const WEEKDAY = new Intl.DateTimeFormat(getLocale(), { weekday: 'short' });
  const DAY = new Intl.DateTimeFormat(getLocale(), { day: 'numeric' });
  const SEPARATOR = ', ';
  const minutes = (workout: HevyWorkoutSummary) => Math.max(0, Math.round((workout.endTime - workout.startTime) / MS_PER_MINUTE));
</script>

<ul>
  {#each workouts as workout (workout.id)}
    <li>
      <a href={workoutHref(workout.id)}>
        <time datetime={new Date(workout.startTime).toISOString()}><span class="num">{DAY.format(workout.startTime)}</span><span class="muted">{WEEKDAY.format(workout.startTime)}</span></time>
        <span class="what">
          <strong>{workout.title}{#if reviewed.has(workout.id)}<Sparkles size={14} role="img" aria-label={m.training_reviewed()} />{/if}</strong>
          <span class="muted small">{workout.exercises.join(SEPARATOR)}</span>
        </span>
        <span class="muted small time">{m.training_minutes({ minutes: minutes(workout) })}</span>
        <ChevronRight size={18} aria-hidden="true" />
      </a>
    </li>
  {/each}
</ul>

<style>
  ul {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li + li {
    border-top: 1px solid var(--rule);
  }
  a {
    display: grid;
    grid-template-columns: 2.5rem minmax(0, 1fr) auto auto;
    align-items: center;
    gap: var(--sp-3);
    padding-block: var(--sp-3);
    color: inherit;
    text-decoration: none;
  }
  li:first-child a {
    padding-top: 0;
  }
  li:last-child a {
    padding-bottom: 0;
  }
  a > :global(svg) {
    color: var(--muted);
  }
  a:hover strong {
    color: var(--accent);
  }
  time {
    display: grid;
    justify-items: center;
    font-size: 0.75rem;
  }
  time .num {
    font-size: 1.6rem;
  }
  .what {
    display: grid;
  }
  .what > * {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  strong :global(svg) {
    margin-inline-start: var(--sp-1);
    color: var(--accent);
    vertical-align: -1px;
  }
  .time {
    white-space: nowrap;
  }
</style>
