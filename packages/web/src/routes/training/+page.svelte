<script lang="ts">
  // /training: entrenos sincronizados de hevy, solo lectura (las series se registran en hevy) con su enlace
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { HEVY_SETTINGS_PATH } from '$lib/paths';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const DATE_FORMAT: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
  const MS_PER_MINUTE = 60_000;
  const dateTime = new Intl.DateTimeFormat(getLocale(), DATE_FORMAT);
  const exercises = new Intl.ListFormat(getLocale(), { style: 'narrow', type: 'unit' });
</script>

<svelte:head><title>{m.tab_training()} · {m.app_name()}</title></svelte:head>

<h1>{m.tab_training()}</h1>

{#if data.workouts === null}
  <p class="muted">{m.training_connect()} <a href={HEVY_SETTINGS_PATH}>{m.hevy_connect()}</a></p>
{:else if data.workouts.length === 0}
  <p class="muted">{m.training_empty()}</p>
{:else}
  <p class="muted">{m.training_readonly()}</p>
  <ul>
    {#each data.workouts as workout (workout.id)}
      <li class="card">
        <div class="head">
          <strong>{workout.title}</strong>
          <a href={workout.url} target="_blank" rel="noopener noreferrer">{m.training_open_in_hevy()}</a>
        </div>
        <p class="muted">
          {dateTime.format(workout.startTime)} · {m.training_minutes({ minutes: Math.round((workout.endTime - workout.startTime) / MS_PER_MINUTE) })}
        </p>
        {#if workout.exercises.length}<p>{exercises.format(workout.exercises)}</p>{/if}
      </li>
    {/each}
  </ul>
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
  .head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--sp-4);
  }
</style>
