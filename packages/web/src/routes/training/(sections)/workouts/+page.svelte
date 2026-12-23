<script lang="ts" module>
  import type { HevyWorkoutsResponse } from '@jevi/contracts';

  // las páginas ya cargadas, en memoria: volver de un entreno deja la lista como estaba. vale mientras empiece por el
  // mismo entreno (los ids de hevy no se repiten entre cuentas)
  let kept: HevyWorkoutsResponse | null = null;
</script>

<script lang="ts">
  // /training/workouts: todos los entrenos por mes; al llegar al final se cargan los anteriores, y una fecha salta a
  // los de hasta ese día
  import { goto } from '$app/navigation';
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { today } from '$lib/nutrition';
  import { DATE_PARAM, WORKOUTS_PATH } from '$lib/paths';
  import { byMonth } from '$lib/training';
  import HealthConsent from '$lib/components/HealthConsent.svelte';
  import WorkoutList from '$lib/components/training/WorkoutList.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const AHEAD = '600px';
  const MONTH = new Intl.DateTimeFormat(getLocale(), { month: 'long', year: 'numeric' });

  // lo de la carga hasta que llegan más páginas
  let list = $derived(kept && kept.workouts[0]?.id === data.list?.workouts[0]?.id ? kept : data.list);
  let busy = $state(false);
  let failed = $state(false);
  let end = $state<HTMLElement>();

  const months = $derived(byMonth(list?.workouts ?? [], (ms) => MONTH.format(ms)));
  const reviewed = $derived(new Set(data.reviews?.evaluations.filter((e) => e.status === 'done').map((e) => e.workoutId)));

  async function more() {
    const from = list;
    if (busy || !from?.next) return;
    busy = true;
    failed = false;
    try {
      const page = await api.hevyWorkouts(from.next);
      // otra fecha mientras tanto: esta página ya no sigue a la lista
      if (list === from) list = kept = { workouts: [...from.workouts, ...page.workouts], next: page.next };
    } catch (err) {
      console.error('[training] más entrenos fallido:', err);
      failed = true;
    } finally {
      busy = false;
    }
  }

  // cada página nueva vuelve a observar el final: si aún se ve, sigue
  $effect(() => {
    if (!end || !list?.next) return;
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && !failed && void more(), { rootMargin: AHEAD });
    observer.observe(end);
    return () => observer.disconnect();
  });

  const jump = (date: string) => goto(date ? `${WORKOUTS_PATH}?${DATE_PARAM}=${date}` : WORKOUTS_PATH, { keepFocus: true });
</script>

<svelte:head><title>{m.training_tab_workouts()} · {m.app_name()}</title></svelte:head>

{#if list}
  {#if list.workouts.length || data.date}
    <div class="jump">
      <label><span class="muted small">{m.workouts_jump()}</span><input type="date" max={today()} value={data.date ?? ''} onchange={(event) => jump(event.currentTarget.value)} /></label>
      {#if data.date}<a class="button secondary" href={WORKOUTS_PATH}>{m.workouts_latest()}</a>{/if}
    </div>
  {/if}
  {#each months as { month, items } (month)}
    <section class="card">
      <h2>{month}</h2>
      <WorkoutList workouts={items} {reviewed} />
    </section>
  {:else}
    <p class="muted">{data.date ? m.workouts_none_before() : m.training_empty()}</p>
  {/each}
  {#if failed}<p class="error" role="alert">{m.error_generic()}</p>{/if}
  {#if list.next}<button type="button" class="button secondary" disabled={busy} bind:this={end} onclick={more}>{m.list_more()}</button>{/if}
{:else}
  <p>{m.health_consent_needed()}</p>
  <HealthConsent readonly={data.readonly} />
{/if}

<style>
  .jump {
    display: flex;
    align-items: end;
    gap: var(--sp-3);
  }
  label {
    display: grid;
    flex: 1;
    gap: var(--sp-1);
    max-width: 260px;
  }
  h2::first-letter {
    text-transform: uppercase;
  }
</style>
