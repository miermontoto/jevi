<script lang="ts">
  // borrar la cuenta: la frase escrita la comprueba también la api (en cualquier idioma); después, a login sin sesión
  import { goto } from '$app/navigation';
  import { ACCOUNT_ERRORS } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode } from '$lib/api';
  import { ACCOUNT_DELETED_PARAM, LOGIN_PATH } from '$lib/paths';

  let { readonly }: { readonly: boolean } = $props();
  let open = $state(false);
  let phrase = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function remove(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = null;
    try {
      await api.deleteAccount({ phrase });
      await goto(`${LOGIN_PATH}?${ACCOUNT_DELETED_PARAM}`, { invalidateAll: true });
    } catch (err) {
      console.error('[account] borrado fallido:', apiErrorCode(err));
      error = apiErrorCode(err) === ACCOUNT_ERRORS.confirmation ? m.account_delete_mismatch() : m.error_generic();
    } finally {
      busy = false;
    }
  }
</script>

<section class="card">
  <h2>{m.account_delete_title()}</h2>
  <p class="muted">{m.account_delete_body()}</p>
  {#if open}
    <form onsubmit={remove}>
      <label>
        <span>{m.account_delete_prompt({ phrase: m.account_delete_phrase() })}</span>
        <input bind:value={phrase} aria-label={m.account_delete_label()} autocomplete="off" autocapitalize="off" spellcheck="false" required />
      </label>
      <div class="actions">
        <button type="submit" class="button danger" disabled={busy || !phrase.trim()}>{m.account_delete_confirm()}</button>
        <button type="button" class="button secondary" onclick={() => (open = false)} disabled={busy}>{m.action_cancel()}</button>
      </div>
    </form>
  {:else}
    <button type="button" class="button secondary" onclick={() => (open = true)} disabled={readonly}>{m.account_delete_start()}</button>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
  form,
  label {
    display: grid;
    gap: var(--sp-3);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
</style>
