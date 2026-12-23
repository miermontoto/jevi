<script lang="ts">
  // el entreno de esta semana: los días entrenados, sus cifras frente a lo habitual y el último entreno; sin hevy, la
  // invitación a conectarlo
  import Check from '@lucide/svelte/icons/check';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { HevyWorkoutSummary, TrainingWeek } from '@jevi/contracts';
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { decimal } from '$lib/nutrition';
  import { HEVY_SETTINGS_PATH, TRAINING_PATH } from '$lib/paths';
  import type { WeekDay } from '$lib/today';

  let { days, training, last }: { days: WeekDay[] | null; training: TrainingWeek | null; last: HevyWorkoutSummary | null } = $props();

  const LETTER = new Intl.DateTimeFormat(getLocale(), { weekday: 'narrow', timeZone: 'UTC' });
  const DAY = new Intl.DateTimeFormat(getLocale(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const LAST = new Intl.DateTimeFormat(getLocale(), { weekday: 'short', day: 'numeric', month: 'short' });
  const midnight = (date: string) => Date.parse(`${date}T00:00:00Z`);
  const stats = $derived([
    { label: m.training_stat_workouts(), value: training?.workouts ?? 0 },
    { label: m.training_stat_sets(), value: training?.workingSets ?? 0 },
    { label: m.training_stat_minutes(), value: training?.minutes ?? 0 },
  ]);
</script>

<section class="card">
  <div class="card-head">
    <h2>{m.today_training_title()}</h2>
    {#if days}<a href={TRAINING_PATH}>{m.tab_training()}<ChevronRight size={18} aria-hidden="true" /></a>{/if}
  </div>

  {#if days}
    <ol>
      {#each days as day (day.date)}
        <li class:trained={day.trained} class:today={day.today} class:future={day.future}>
          <span class="letter muted small" aria-hidden="true">{LETTER.format(midnight(day.date))}</span>
          <span class="mark" role="img" aria-label="{DAY.format(midnight(day.date))}: {day.trained ? m.today_day_trained() : m.today_day_rest()}">
            {#if day.trained}<Check size={18} strokeWidth={3} aria-hidden="true" />{/if}
          </span>
        </li>
      {/each}
    </ol>
    <dl>
      {#each stats as stat (stat.label)}
        <div><dd class="num">{decimal(stat.value)}</dd><dt class="muted small">{stat.label}</dt></div>
      {/each}
    </dl>
    {#if training?.baselineWorkouts != null}<p class="muted small">{m.training_baseline({ value: decimal(training.baselineWorkouts) })}</p>{/if}
    {#if last}
      <p class="last"><span><span class="muted small">{m.today_last_workout()}</span><strong>{last.title}</strong></span><span class="muted small">{LAST.format(last.startTime)}</span></p>
    {/if}
  {:else}
    <p class="muted">{m.training_connect()}</p>
    <a class="button secondary" href={HEVY_SETTINGS_PATH}>{m.hevy_connect()}</a>
  {/if}
</section>

<style>
  ol {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    justify-items: center;
    gap: var(--sp-1);
  }
  .mark {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border: 2px solid transparent;
    border-radius: 50%;
    background: var(--raised);
  }
  .future .mark {
    border-color: var(--raised);
    background: none;
  }
  .today .mark {
    border-color: var(--accent);
  }
  .today .letter {
    color: var(--text);
    font-weight: 600;
  }
  .letter::after {
    content: '';
    display: block;
    height: 2px;
  }
  .today .letter::after {
    background: var(--accent);
  }
  .trained .mark {
    background: var(--accent);
    color: var(--accent-ink);
  }
  dl {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--sp-3);
  }
  dl .num {
    font-size: 1.9rem;
  }
  .last {
    display: flex;
    justify-content: space-between;
    align-items: end;
    gap: var(--sp-3);
    padding-top: var(--sp-4);
    border-top: 1px solid var(--rule);
  }
  .last > span:first-child {
    display: grid;
  }
</style>
