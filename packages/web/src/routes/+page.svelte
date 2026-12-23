<script lang="ts">
  // hoy: lo que queda de energía y macros, la semana de entreno, lo que toca subir, el peso y las comidas guardadas más
  // usadas a un toque; sin consentimiento de salud, el que lo pide
  import { invalidate } from '$app/navigation';
  import { addDays, localDate } from '@jevi/contracts';
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { DAY_DEPENDENCY } from '$lib/paths';
  import { browserTimeZone } from '$lib/nutrition';
  import { fuelTargets, readyToProgress, trainedWeek } from '$lib/today';
  import FuelCard from '$lib/components/today/FuelCard.svelte';
  import NextLoads from '$lib/components/today/NextLoads.svelte';
  import TrainingCard from '$lib/components/today/TrainingCard.svelte';
  import SavedMeals from '$lib/components/food/SavedMeals.svelte';
  import WeightCard from '$lib/components/WeightCard.svelte';
  import HealthConsent from '$lib/components/HealthConsent.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const QUICK_SAVED_MEALS = 3;
  const WEEK = [0, 1, 2, 3, 4, 5, 6];
  const dayFormat = new Intl.DateTimeFormat(getLocale(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

  const fields = $derived(data.week?.fields ?? null);
  const targets = $derived(fuelTargets(data.goal?.targets ?? null, (fields?.targets ?? fields?.nextTargets)?.value ?? null));
  const days = $derived(
    data.week && data.workouts && data.day
      ? trainedWeek(
          WEEK.map((offset) => addDays(data.week!.weekStart, offset)),
          data.workouts.map((workout) => localDate(workout.startTime, browserTimeZone())),
          data.day.date,
        )
      : null,
  );
</script>

<svelte:head><title>{m.tab_today()} · {m.app_name()}</title></svelte:head>

<header>
  {#if data.day}<p class="muted">{dayFormat.format(Date.parse(`${data.day.date}T00:00:00Z`))}</p>{/if}
  <h1>{m.tab_today()}</h1>
</header>

{#if data.day}
  <div class="dashboard">
    <div class="column">
      <FuelCard day={data.day} {targets} readonly={data.readonly} />
      <TrainingCard {days} training={fields?.training?.value ?? null} last={data.workouts?.[0] ?? null} />
    </div>
    <div class="column">
      {#if days}<NextLoads ready={readyToProgress(fields?.progression.map((f) => f.value) ?? [])} />{/if}
      <WeightCard entries={data.weights} trend={fields?.weight?.value ?? null} slope={fields?.weightSlope?.value ?? null} readonly={data.readonly} />
      {#if data.savedMeals.length && !data.readonly}
        <section class="card">
          <h2>{m.saved_meals_title()}</h2>
          {#key data.savedMeals}
            <SavedMeals meals={data.savedMeals.slice(0, QUICK_SAVED_MEALS)} date={data.day.date} onLogged={() => invalidate(DAY_DEPENDENCY)} />
          {/key}
        </section>
      {/if}
    </div>
  </div>
{:else}
  <p>{m.health_consent_needed()}</p>
  <HealthConsent readonly={data.readonly} />
{/if}

<style>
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
  @media (min-width: 900px) {
    .dashboard {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
