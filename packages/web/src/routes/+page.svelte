<script lang="ts">
  // hoy: lo comido hasta ahora (con enlace a registrar) y el peso; sin consentimiento de salud, el que lo pide
  import { m } from '$lib/paraglide/messages';
  import { FOOD_PATH } from '$lib/paths';
  import DayTotals from '$lib/components/food/DayTotals.svelte';
  import WeightCard from '$lib/components/WeightCard.svelte';
  import HealthConsent from '$lib/components/HealthConsent.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<svelte:head><title>{m.tab_today()} · {m.app_name()}</title></svelte:head>

<h1>{m.tab_today()}</h1>

{#if data.day}
  <section class="card">
    <h2>{m.today_intake()}</h2>
    <DayTotals day={data.day} />
    <a class="button" href={FOOD_PATH}>{m.today_log_food()}</a>
  </section>

  <WeightCard entries={data.weights} readonly={data.readonly} />
{:else}
  <p>{m.health_consent_needed()}</p>
  <HealthConsent readonly={data.readonly} />
{/if}
