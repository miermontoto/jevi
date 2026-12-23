<script lang="ts">
  // el entreno de esta semana: los días entrenados, sus cifras frente a lo habitual y el último entreno; sin hevy, la
  // invitación a conectarlo
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { HevyWorkoutSummary, TrainingWeek } from '@jevi/contracts';
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { HEVY_SETTINGS_PATH, TRAINING_PATH, workoutHref } from '$lib/paths';
  import WeekSummary from '$lib/components/training/WeekSummary.svelte';
  import type { WeekDay } from '$lib/today';

  let { days, training, last }: { days: WeekDay[] | null; training: TrainingWeek | null; last: HevyWorkoutSummary | null } = $props();

  const LAST = new Intl.DateTimeFormat(getLocale(), { weekday: 'short', day: 'numeric', month: 'short' });
</script>

<section class="card">
  <div class="card-head">
    <h2>{m.today_training_title()}</h2>
    {#if days}<a href={TRAINING_PATH}>{m.tab_training()}<ChevronRight size={18} aria-hidden="true" /></a>{/if}
  </div>

  {#if days}
    <WeekSummary {days} {training} />
    {#if last}
      <a class="last" href={workoutHref(last.id)}>
        <span><span class="muted small">{m.today_last_workout()}</span><strong>{last.title}</strong></span><span class="muted small">{LAST.format(last.startTime)}</span>
      </a>
    {/if}
  {:else}
    <p class="muted">{m.training_connect()}</p>
    <a class="button secondary" href={HEVY_SETTINGS_PATH}>{m.hevy_connect()}</a>
  {/if}
</section>

<style>
  .last {
    display: flex;
    justify-content: space-between;
    align-items: end;
    gap: var(--sp-3);
    padding-top: var(--sp-4);
    border-top: 1px solid var(--rule);
    color: inherit;
    text-decoration: none;
  }
  .last > span:first-child {
    display: grid;
  }
</style>
