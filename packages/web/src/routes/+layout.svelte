<script lang="ts">
  // safe areas de ios como tokens; el resto del tema en app.css
  import '@platform/ui/base.css';
  import '@platform/ui/safe-area.css';
  import '../fonts.css';
  import '../app.css';
  import { onMount } from 'svelte';
  import { dev } from '$app/environment';
  import { page } from '$app/state';
  import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
  import { trackNavigations } from '@platform/observability/browser';
  import Brand from '$lib/components/Brand.svelte';
  import PairingNotices from '$lib/components/PairingNotices.svelte';
  import TabBar from '$lib/components/TabBar.svelte';
  import TermsGate from '$lib/components/TermsGate.svelte';
  import { api } from '$lib/api';
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { BARE_PATHS, HEVY_SETTINGS_PATH, LOGIN_PATH, PUBLIC_PATHS, SETTINGS_PATH, SW_PATH } from '$lib/paths';

  import type { LayoutProps } from './$types';

  let { children, data }: LayoutProps = $props();

  // spans de carga y de cada navegación: los fetch de sus load cuelgan de ellos en la traza
  trackNavigations({ beforeNavigate, afterNavigate });

  const bare = $derived(BARE_PATHS.has(page.url.pathname));
  // sin los términos vigentes aceptados, la pantalla que los pide en lugar de la página (también la del consent de un
  // runner); ajustes y sus pestañas quedan abiertos para reducir el tratamiento (cerrar sesión, exportar, borrar,
  // desconectar hevy, desvincular una máquina) y el escaparate de solo lectura no los acepta
  const ungated = (path: string): boolean => PUBLIC_PATHS.has(path) || path === SETTINGS_PATH || path.startsWith(`${SETTINGS_PATH}/`);
  const pendingTerms = $derived(!data.readonly && data.termsStatus !== 'accepted' && !ungated(page.url.pathname) ? data.termsStatus : null);
  // hevy rechazó el acceso: aviso en toda la app salvo en la pantalla donde se reconecta
  const hevyBroken = $derived(data.hevy?.connection?.status === 'broken' && page.url.pathname !== HEVY_SETTINGS_PATH);

  let leaving = $state(false);

  // salir del escaparate: su sesión se borra (lo único que escribe) y vuelve al login
  async function exitDemo() {
    leaving = true;
    try {
      await api.logout();
      await goto(LOGIN_PATH, { invalidateAll: true });
    } catch (err) {
      console.error('[demo] salida fallida:', err);
    } finally {
      leaving = false;
    }
  }

  onMount(() => {
    document.documentElement.lang = getLocale();
    // pwa: el sw generado precachea el shell; vite dev no lo emite
    if (!dev && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register(SW_PATH).catch((err: unknown) => console.error('[pwa] no se pudo registrar el service worker:', err));
    }
  });
</script>

{#if pendingTerms}
  <TermsGate status={pendingTerms} />
{:else if bare}
  {@render children()}
{:else}
  <div class="app">
    <header class="appbar"><Brand /></header>
    <main class="view">
      {#if data.demo}
        <p class="notice demo" role="status">
          <span>{m.demo_banner()}</span>
          <button type="button" class="link" disabled={leaving} onclick={exitDemo}>{m.demo_exit()}</button>
        </p>
      {/if}
      {#if hevyBroken}<p class="notice" role="alert">{m.hevy_banner_broken()} <a href={HEVY_SETTINGS_PATH}>{m.hevy_reconnect()}</a></p>{/if}
      {#if data.agent?.notices.length}<PairingNotices notices={data.agent.notices} readonly={data.readonly} />{/if}
      {@render children()}
    </main>
    <TabBar />
  </div>
{/if}

<style>
  .app {
    display: grid;
    grid-template-rows: auto 1fr auto;
    min-height: 100dvh;
  }
  .appbar {
    padding: max(var(--sp-3), var(--safe-top)) max(var(--sp-4), var(--safe-right)) 0 max(var(--sp-4), var(--safe-left));
  }
  .demo {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--sp-2);
    padding: var(--sp-2) var(--sp-3);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 600;
    text-decoration: underline;
    cursor: pointer;
  }
  .app .view {
    padding-top: var(--sp-4);
  }
  /* escritorio: la navegación pasa a un raíl a la izquierda, con la marca */
  @media (min-width: 900px) {
    .app {
      grid-template: 'nav main' 1fr / var(--rail-w) minmax(0, 1fr);
    }
    .app :global(.tabbar) {
      grid-area: nav;
    }
    .appbar {
      display: none;
    }
    .app .view {
      grid-area: main;
      padding: max(var(--sp-6), var(--safe-top)) max(var(--sp-6), var(--safe-right)) var(--sp-6) var(--sp-6);
    }
  }
</style>
