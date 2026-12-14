<script lang="ts">
  // safe areas de ios como tokens; el resto del tema en app.css
  import '@platform/ui/base.css';
  import '@platform/ui/safe-area.css';
  import '../app.css';
  import { onMount } from 'svelte';
  import { dev } from '$app/environment';
  import { page } from '$app/state';
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { trackNavigations } from '@platform/observability/browser';
  import PairingNotices from '$lib/components/PairingNotices.svelte';
  import TabBar from '$lib/components/TabBar.svelte';
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { HEVY_SETTINGS_PATH, PUBLIC_PATHS, SW_PATH } from '$lib/paths';

  import type { LayoutProps } from './$types';

  let { children, data }: LayoutProps = $props();

  // spans de carga y de cada navegación: los fetch de sus load cuelgan de ellos en la traza
  trackNavigations({ beforeNavigate, afterNavigate });

  const bare = $derived(PUBLIC_PATHS.has(page.url.pathname));
  // hevy rechazó el acceso: aviso en toda la app salvo en la pantalla donde se reconecta
  const hevyBroken = $derived(data.hevy?.connection?.status === 'broken' && page.url.pathname !== HEVY_SETTINGS_PATH);

  onMount(() => {
    document.documentElement.lang = getLocale();
    // pwa: el sw generado precachea el shell; vite dev no lo emite
    if (!dev && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register(SW_PATH).catch((err: unknown) => console.error('[pwa] no se pudo registrar el service worker:', err));
    }
  });
</script>

{#if bare}
  {@render children()}
{:else}
  <div class="app">
    <main class="view">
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
    grid-template-rows: 1fr auto;
    min-height: 100dvh;
  }
</style>
