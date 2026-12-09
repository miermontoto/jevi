<script lang="ts">
  // barra de las cinco pestañas de la app (pegada abajo, respeta la safe area)
  import { page } from '$app/state';
  import { m } from '$lib/paraglide/messages';
  import { FOOD_PATH, HOME_PATH, REVIEWS_PATH, SETTINGS_PATH, TRAINING_PATH } from '$lib/paths';

  const TABS = [
    { href: HOME_PATH, label: m.tab_today },
    { href: FOOD_PATH, label: m.tab_food },
    { href: TRAINING_PATH, label: m.tab_training },
    { href: REVIEWS_PATH, label: m.tab_reviews },
    { href: SETTINGS_PATH, label: m.tab_settings },
  ];

  const isActive = (href: string, path: string): boolean =>
    href === HOME_PATH ? path === HOME_PATH : path === href || path.startsWith(`${href}/`);
</script>

<nav class="tabbar" aria-label={m.nav_label()}>
  {#each TABS as tab (tab.href)}
    {@const active = isActive(tab.href, page.url.pathname)}
    <a href={tab.href} class:active aria-current={active ? 'page' : undefined}>{tab.label()}</a>
  {/each}
</nav>

<style>
  .tabbar {
    position: sticky;
    bottom: 0;
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    min-height: var(--tabbar-h);
    padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
    background: var(--surface);
    border-top: 1px solid var(--rule);
  }
  a {
    display: grid;
    place-items: center;
    font-size: 0.8rem;
    color: var(--muted);
    text-decoration: none;
  }
  a.active {
    color: var(--accent);
    font-weight: 600;
  }
</style>
