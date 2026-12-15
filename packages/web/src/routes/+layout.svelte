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
  import TermsGate from '$lib/components/TermsGate.svelte';
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { BARE_PATHS, HEVY_SETTINGS_PATH, SETTINGS_PATH, SW_PATH } from '$lib/paths';

  import type { LayoutProps } from './$types';

  let { children, data }: LayoutProps = $props();

  // spans de carga y de cada navegación: los fetch de sus load cuelgan de ellos en la traza
  trackNavigations({ beforeNavigate, afterNavigate });

  const bare = $derived(BARE_PATHS.has(page.url.pathname));
  // sin los términos vigentes aceptados, la pantalla que los pide en su lugar; ajustes queda abierto (cerrar sesión,
  // exportar, borrar) y el escaparate de solo lectura no los acepta
  const pendingTerms = $derived(!data.readonly && data.termsStatus !== 'accepted' && page.url.pathname !== SETTINGS_PATH ? data.termsStatus : null);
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
{:else if pendingTerms}
  <TermsGate status={pendingTerms} />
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
