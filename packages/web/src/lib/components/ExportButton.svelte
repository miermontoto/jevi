<script lang="ts">
  // descarga todo lo del titular (export/1): en ajustes y antes de retirar un consentimiento. una sesión de solo
  // lectura no exporta; el tope por titular sale como rate_limited
  import { NUTRITION_ERRORS } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode } from '$lib/api';

  let { label, readonly, secondary = false }: { label: string; readonly: boolean; secondary?: boolean } = $props();
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function download() {
    busy = true;
    error = null;
    try {
      await api.exportAccount();
    } catch (err) {
      console.error('[account] exportación fallida:', err);
      error = apiErrorCode(err) === NUTRITION_ERRORS.rateLimited ? m.rate_limited() : m.error_generic();
    } finally {
      busy = false;
    }
  }
</script>

<button type="button" class="button" class:secondary onclick={download} disabled={busy || readonly}>{busy ? m.account_export_busy() : label}</button>
{#if error}<p class="error" role="alert">{error}</p>{/if}
