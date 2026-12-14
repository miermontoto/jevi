<script lang="ts">
  // aviso de cada vinculación nueva en toda la app, con un clic para revocarla, hasta que el titular lo descarta
  import { invalidate } from '$app/navigation';
  import type { PairingNoticeView } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { AGENT_DEPENDENCY } from '$lib/paths';

  let { notices, readonly }: { notices: PairingNoticeView[]; readonly: boolean } = $props();
  let busy = $state(false);
  let failed = $state(false);

  async function run(what: string, task: () => Promise<unknown>) {
    busy = true;
    failed = false;
    try {
      await task();
      await invalidate(AGENT_DEPENDENCY);
    } catch (err) {
      console.error(`[agent] ${what} fallido:`, err);
      failed = true;
    } finally {
      busy = false;
    }
  }

  function revoke(notice: PairingNoticeView) {
    if (confirm(m.agent_machine_revoke_confirm())) void run('revocación', () => api.unpairMachine(notice.machineId));
  }
</script>

{#each notices as notice (notice.id)}
  <div class="notice" role="alert">
    <p>{m.pairing_notice({ label: notice.label ?? m.pairing_notice_unknown() })}</p>
    {#if !readonly}
      <div class="actions">
        <button type="button" class="button secondary" disabled={busy} onclick={() => revoke(notice)}>{m.pairing_notice_not_me()}</button>
        <button type="button" class="button secondary" disabled={busy} onclick={() => run('descarte del aviso', () => api.dismissPairingNotice(notice.id))}>{m.pairing_notice_dismiss()}</button>
      </div>
    {/if}
  </div>
{/each}
{#if failed}<p class="error" role="alert">{m.error_generic()}</p>{/if}

<style>
  .notice {
    display: grid;
    gap: var(--sp-2);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
</style>
