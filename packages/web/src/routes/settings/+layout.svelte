<script lang="ts">
  // /settings: pestañas de subsección sobre el shell compartido de la plataforma
  import { page } from '$app/state';
  import SettingsTabs from '@platform/ui/SettingsTabs.svelte';
  import { m } from '$lib/paraglide/messages';
  import { AGENT_SETTINGS_PATH, HEVY_SETTINGS_PATH, SESSIONS_PATH, SETTINGS_PATH } from '$lib/paths';

  let { children } = $props();

  const tabs = [
    { href: SETTINGS_PATH, label: m.settings_general() },
    { href: HEVY_SETTINGS_PATH, label: m.settings_hevy() },
    { href: AGENT_SETTINGS_PATH, label: m.settings_agent() },
    { href: SESSIONS_PATH, label: m.settings_sessions() },
  ];
</script>

<svelte:head><title>{m.tab_settings()} · {m.app_name()}</title></svelte:head>

<SettingsTabs title={m.tab_settings()} {tabs} currentPath={page.url.pathname}>
  <div class="sections">{@render children()}</div>
</SettingsTabs>

<style>
  .sections {
    display: grid;
    gap: var(--sp-4);
  }
</style>
