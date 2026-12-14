<script lang="ts">
  // hoy: lo comido hasta ahora (con enlace a registrar), las comidas guardadas más usadas a un toque y el peso; sin
  // consentimiento de salud, el que lo pide
  import { invalidate } from '$app/navigation';
  import { m } from '$lib/paraglide/messages';
  import { DAY_DEPENDENCY, FOOD_PATH } from '$lib/paths';
  import DayTotals from '$lib/components/food/DayTotals.svelte';
  import SavedMeals from '$lib/components/food/SavedMeals.svelte';
  import WeightCard from '$lib/components/WeightCard.svelte';
  import HealthConsent from '$lib/components/HealthConsent.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const QUICK_SAVED_MEALS = 3;
</script>

<svelte:head><title>{m.tab_today()} · {m.app_name()}</title></svelte:head>

<h1>{m.tab_today()}</h1>

{#if data.day}
  <section class="card">
    <h2>{m.today_intake()}</h2>
    <DayTotals day={data.day} />
    <a class="button" href={FOOD_PATH}>{m.today_log_food()}</a>
  </section>

  {#if data.savedMeals.length && !data.readonly}
    <section class="card">
      <h2>{m.saved_meals_title()}</h2>
      {#key data.savedMeals}
        <SavedMeals meals={data.savedMeals.slice(0, QUICK_SAVED_MEALS)} date={data.day.date} onLogged={() => invalidate(DAY_DEPENDENCY)} />
      {/key}
    </section>
  {/if}

  <WeightCard entries={data.weights} readonly={data.readonly} />
{:else}
  <p>{m.health_consent_needed()}</p>
  <HealthConsent readonly={data.readonly} />
{/if}
