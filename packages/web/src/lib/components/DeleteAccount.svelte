<script lang="ts">
  // borrar la cuenta: si la api lo pide, primero un login reciente en mier id (el step-up, navegación completa que vuelve
  // aquí con ?reauth=done|failed); después la frase escrita, que la api comprueba también (en cualquier idioma); al
  // final, a login sin sesión
  import { afterNavigate, goto } from '$app/navigation';
  import { ACCOUNT_ERRORS, REAUTH_PARAM, REAUTH_RESULTS, REAUTH_START_PATH } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, API_BASE, apiErrorCode } from '$lib/api';
  import { ACCOUNT_DELETED_PARAM, LOGIN_PATH } from '$lib/paths';

  type Step = 'closed' | 'reauth' | 'phrase';

  let { readonly }: { readonly: boolean } = $props();
  let step = $state<Step>('closed');
  let phrase = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let confirmed = $state(false);
  // el control principal del paso abierto: recibe el foco (y lo trae a la vista al volver del step-up)
  let control = $state<HTMLElement | null>(null);

  const DELETE_ERRORS: Readonly<Record<string, () => string>> = {
    [ACCOUNT_ERRORS.reauthRequired]: m.account_reauth_expired,
    [ACCOUNT_ERRORS.confirmation]: m.account_delete_mismatch,
  };
  const reauthUrl = `${API_BASE}${REAUTH_START_PATH}`;

  $effect(() => control?.focus());

  async function begin() {
    busy = true;
    error = null;
    try {
      step = (await api.deleteStatus()).reauthRequired ? 'reauth' : 'phrase';
    } catch (err) {
      console.error('[account] estado del borrado no disponible:', apiErrorCode(err));
      error = m.error_generic();
    } finally {
      busy = false;
    }
  }

  // tras el foco que repone sveltekit al navegar: la vuelta del step-up abre su paso
  afterNavigate(({ to }) => {
    const returned = REAUTH_RESULTS.find((result) => result === to?.url.searchParams.get(REAUTH_PARAM));
    if (!returned || readonly) return;
    if (returned === 'failed') {
      step = 'reauth';
      error = m.account_reauth_failed();
      return;
    }
    confirmed = true;
    void begin();
  });

  function cancel() {
    step = 'closed';
    error = null;
    confirmed = false;
  }

  async function remove(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = null;
    try {
      await api.deleteAccount({ phrase });
      await goto(`${LOGIN_PATH}?${ACCOUNT_DELETED_PARAM}`, { invalidateAll: true });
    } catch (err) {
      const code = apiErrorCode(err);
      console.error('[account] borrado fallido:', code);
      // la confirmación caducó mientras escribía: otra vez el step-up
      if (code === ACCOUNT_ERRORS.reauthRequired) {
        step = 'reauth';
        confirmed = false;
      }
      error = (DELETE_ERRORS[code ?? ''] ?? m.error_generic)();
    } finally {
      busy = false;
    }
  }
</script>

<section class="card">
  <h2>{m.account_delete_title()}</h2>
  <p class="muted">{m.account_delete_body()}</p>
  {#if step === 'reauth'}
    <h3>{m.account_reauth_title()}</h3>
    <div class="actions">
      <a class="button" href={reauthUrl} data-sveltekit-reload bind:this={control}>{m.account_reauth_start()}</a>
      <button type="button" class="button secondary" onclick={cancel}>{m.action_cancel()}</button>
    </div>
  {:else if step === 'phrase'}
    {#if confirmed}<p class="notice" role="status">{m.account_reauth_done()}</p>{/if}
    <form onsubmit={remove}>
      <label>
        <span>{m.account_delete_prompt({ phrase: m.account_delete_phrase() })}</span>
        <input bind:this={control} bind:value={phrase} aria-label={m.account_delete_label()} autocomplete="off" autocapitalize="off" spellcheck="false" required />
      </label>
      <div class="actions">
        <button type="submit" class="button danger" disabled={busy || !phrase.trim()}>{m.account_delete_confirm()}</button>
        <button type="button" class="button secondary" onclick={cancel} disabled={busy}>{m.action_cancel()}</button>
      </div>
    </form>
  {:else}
    <button type="button" class="button secondary" onclick={begin} disabled={readonly || busy}>{m.account_delete_start()}</button>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
  h3 {
    margin: 0;
    font-size: 1rem;
  }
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
