<script lang="ts">
  // una semana de entreno: los días con alguno y sus cifras, con la media de las cuatro anteriores
  import Check from '@lucide/svelte/icons/check';
  import type { TrainingWeek } from '@jevi/contracts';
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { decimal } from '$lib/nutrition';
  import type { WeekDay } from '$lib/today';

  let { days, training }: { days: WeekDay[]; training: TrainingWeek | null } = $props();

  const LETTER = new Intl.DateTimeFormat(getLocale(), { weekday: 'narrow', timeZone: 'UTC' });
  const DAY = new Intl.DateTimeFormat(getLocale(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const midnight = (date: string) => Date.parse(`${date}T00:00:00Z`);
  const stats = $derived([
    { label: m.training_stat_workouts(), value: training?.workouts ?? 0 },
    { label: m.training_stat_sets(), value: training?.workingSets ?? 0 },
    { label: m.training_stat_minutes(), value: training?.minutes ?? 0 },
  ]);
</script>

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
</style>
