<script lang="ts">
  // /training/exercises: cada ejercicio hecho alguna vez, del último entrenado al más antiguo, con su mejor 1rm
  // estimado y la línea de sus últimas sesiones
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { decimal, today } from '$lib/nutrition';
  import { exerciseHref } from '$lib/paths';
  import { searchExercises } from '$lib/training';
  import HealthConsent from '$lib/components/HealthConsent.svelte';
  import Sparkline from '$lib/components/metrics/Sparkline.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const YEAR_CHARS = 4;
  const DAY = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const MONTH = new Intl.DateTimeFormat(getLocale(), { month: 'short', year: 'numeric', timeZone: 'UTC' });
  // el día si es de este año; si no, el mes con su año
  const lastOf = (date: string) => (date.slice(0, YEAR_CHARS) === today().slice(0, YEAR_CHARS) ? DAY : MONTH).format(Date.parse(`${date}T00:00:00Z`));
  let search = $state('');
  const found = $derived(searchExercises(data.exercises ?? [], search));
</script>

<svelte:head><title>{m.training_tab_exercises()} · {m.app_name()}</title></svelte:head>

{#if !data.exercises}
  <p>{m.health_consent_needed()}</p>
  <HealthConsent readonly={data.readonly} />
{:else if data.exercises.length === 0}
  <p class="muted">{m.exercises_empty()}</p>
{:else}
  <input type="search" placeholder={m.exercises_search()} aria-label={m.exercises_search()} autocomplete="off" bind:value={search} />
  {#if found.length}
    <ul class="card">
      {#each found as exercise (exercise.templateId)}
        <li>
          <a href={exerciseHref(exercise.templateId)}>
            <span class="what">
              <strong>{exercise.title}</strong>
              <span class="muted small">{m.exercise_sessions({ count: exercise.sessions })} · {lastOf(exercise.lastDate)}</span>
            </span>
            <span class="line"><Sparkline values={exercise.recentE1rmKg} label={exercise.title} /></span>
            {#if exercise.bestE1rmKg !== null}<span class="num">{m.weight_value({ kg: decimal(exercise.bestE1rmKg) })}</span>{/if}
          </a>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="muted">{m.exercises_none()}</p>
  {/if}
{/if}

<style>
  ul {
    gap: 0;
    margin: 0;
    list-style: none;
  }
  li + li {
    border-top: 1px solid var(--rule);
  }
  a {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 72px 5rem;
    align-items: center;
    gap: var(--sp-3);
    padding-block: var(--sp-3);
    color: inherit;
    text-decoration: none;
  }
  a:hover strong {
    color: var(--accent);
  }
  li:first-child a {
    padding-top: 0;
  }
  li:last-child a {
    padding-bottom: 0;
  }
  .what {
    display: grid;
  }
  .line :global(svg) {
    display: block;
    width: 100%;
    height: auto;
  }
  .num {
    font-size: 1.35rem;
    text-align: right;
    white-space: nowrap;
  }
</style>
