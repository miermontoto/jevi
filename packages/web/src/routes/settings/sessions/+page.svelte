<script lang="ts">
  // /settings/sessions: sesiones de login activas y cerrar las demás
  import { invalidateAll } from '$app/navigation';
  import SessionsPanel from '@platform/ui/SessionsPanel.svelte';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let busy = $state(false);
  let failed = $state(false);

  const labels = {
    current: m.sessions_current(),
    unknownAgent: m.sessions_unknown_agent(),
    created: m.sessions_created(),
    expires: m.sessions_expires(),
    logoutOthers: m.sessions_logout_others(),
    empty: m.sessions_empty(),
  };

  async function logoutOthers() {
    if (!confirm(m.sessions_confirm())) return;
    busy = true;
    try {
      await api.logoutOtherSessions();
      await invalidateAll();
    } catch (err) {
      console.error('[sessions] no se pudieron cerrar las demás sesiones:', err);
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

<section class="card">
  <h2>{m.sessions_title()}</h2>
  {#if data.sessions}
    <SessionsPanel sessions={data.sessions} {busy} onlogoutothers={logoutOthers} {labels} />
  {:else}
    <p class="muted">{m.demo_readonly()}</p>
  {/if}
  {#if failed}<p class="error" role="alert">{m.error_generic()}</p>{/if}
</section>
