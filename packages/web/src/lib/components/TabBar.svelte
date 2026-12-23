<script lang="ts">
  // las cinco secciones: barra pegada abajo en móvil (respeta la safe area), raíl a la izquierda en escritorio
  import { page } from '$app/state';
  import Dumbbell from '@lucide/svelte/icons/dumbbell';
  import House from '@lucide/svelte/icons/house';
  import Settings from '@lucide/svelte/icons/settings';
  import TrendingUp from '@lucide/svelte/icons/trending-up';
  import Utensils from '@lucide/svelte/icons/utensils';
  import Brand from '$lib/components/Brand.svelte';
  import { m } from '$lib/paraglide/messages';
  import { FOOD_PATH, HOME_PATH, REVIEWS_PATH, SETTINGS_PATH, TRAINING_PATH } from '$lib/paths';

  const TABS = [
    { href: HOME_PATH, label: m.tab_today, Icon: House },
    { href: FOOD_PATH, label: m.tab_food, Icon: Utensils },
    { href: TRAINING_PATH, label: m.tab_training, Icon: Dumbbell },
    { href: REVIEWS_PATH, label: m.tab_reviews, Icon: TrendingUp },
    { href: SETTINGS_PATH, label: m.tab_settings, Icon: Settings },
  ];
  const ICON_SIZE = 22;

  const isActive = (href: string, path: string): boolean =>
    href === HOME_PATH ? path === HOME_PATH : path === href || path.startsWith(`${href}/`);
</script>

<nav class="tabbar" aria-label={m.nav_label()}>
  <div class="brand"><Brand /></div>
  {#each TABS as { href, label, Icon } (href)}
    {@const active = isActive(href, page.url.pathname)}
    <a {href} class:active aria-current={active ? 'page' : undefined}>
      <Icon size={ICON_SIZE} aria-hidden="true" />
      <span>{label()}</span>
    </a>
  {/each}
</nav>

<style>
  .tabbar {
    position: sticky;
    bottom: 0;
    z-index: 2;
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    min-height: var(--tabbar-h);
    padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
    background: var(--surface);
    border-top: 1px solid var(--rule);
  }
  .brand {
    display: none;
  }
  a {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 2px;
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--muted);
    text-decoration: none;
  }
  a.active {
    color: var(--accent);
  }
  @media (min-width: 900px) {
    .tabbar {
      top: 0;
      bottom: auto;
      grid-template-columns: 1fr;
      align-content: start;
      gap: var(--sp-1);
      height: 100dvh;
      padding: max(var(--sp-6), var(--safe-top)) var(--sp-3) var(--sp-4) max(var(--sp-3), var(--safe-left));
      border-top: 0;
      border-right: 1px solid var(--rule);
    }
    .brand {
      display: block;
      padding: 0 var(--sp-3) var(--sp-5);
    }
    a {
      grid-auto-flow: column;
      justify-content: start;
      align-items: center;
      gap: var(--sp-3);
      min-height: var(--touch);
      padding: 0 var(--sp-3);
      border-radius: var(--radius);
      font-size: 1rem;
    }
    a:hover {
      color: var(--text);
    }
    a.active {
      background: color-mix(in srgb, var(--accent) 12%, transparent);
    }
  }
</style>
