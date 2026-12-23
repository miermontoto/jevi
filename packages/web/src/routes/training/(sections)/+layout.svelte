<script lang="ts">
  // entreno: la semana, todos los entrenos y los ejercicios, en pestañas; sin hevy conectado, la invitación a hacerlo
  import { page } from '$app/state';
  import { m } from '$lib/paraglide/messages';
  import { EXERCISES_PATH, HEVY_SETTINGS_PATH, TRAINING_PATH, WORKOUTS_PATH } from '$lib/paths';
  import type { LayoutProps } from './$types';

  let { data, children }: LayoutProps = $props();

  const SECTIONS = [
    { href: TRAINING_PATH, label: m.training_tab_week },
    { href: WORKOUTS_PATH, label: m.training_tab_workouts },
    { href: EXERCISES_PATH, label: m.training_tab_exercises },
  ];
</script>

<h1>{m.tab_training()}</h1>

{#if data.hevy?.connection || data.demo}
  <nav aria-label={m.training_nav_label()}>
    {#each SECTIONS as { href, label } (href)}
      <a {href} aria-current={page.url.pathname === href ? 'page' : undefined}>{label()}</a>
    {/each}
  </nav>
  {@render children()}
{:else}
  <section class="card">
    <p class="muted">{m.training_connect()}</p>
    <a class="button" href={HEVY_SETTINGS_PATH}>{m.hevy_connect()}</a>
  </section>
{/if}

<style>
  nav {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--sp-1);
    padding: var(--sp-1);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  a:not(.button) {
    display: grid;
    place-items: center;
    min-height: var(--touch);
    border-radius: calc(var(--radius-lg) - var(--sp-1));
    color: var(--muted);
    font-weight: 500;
    text-decoration: none;
  }
  a[aria-current] {
    background: var(--raised);
    color: var(--text);
  }
  @media (min-width: 900px) {
    nav {
      justify-self: start;
      min-width: 420px;
    }
  }
</style>
