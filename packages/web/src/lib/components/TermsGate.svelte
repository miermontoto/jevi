<script lang="ts">
  // las condiciones de uso, antes de nada (y otra vez si cambian): enlaces a ellas y a la privacidad, la casilla de la
  // edad mínima y aceptar con el sha256 del documento que sirve la api (si cambió entretanto, 409 y se vuelve a pedir);
  // ajustes sigue abierto para cerrar sesión, exportar o borrar la cuenta sin aceptarlas
  import { invalidateAll } from '$app/navigation';
  import { ACCOUNT_ERRORS, TERMS_CONSENT, type ConsentTextResponse, type TermsStatus } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode } from '$lib/api';
  import { getLocale } from '$lib/i18n';
  import { PRIVACY_PATH, SETTINGS_PATH, TERMS_PATH } from '$lib/paths';

  let { status }: { status: TermsStatus } = $props();
  let served = $state<ConsentTextResponse | null>(null);
  let adult = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function load() {
    try {
      served = await api.consentText(TERMS_CONSENT, getLocale());
    } catch (err) {
      console.error('[terms] texto no disponible:', err);
      error = m.error_generic();
    }
  }

  $effect(() => {
    void load();
  });

  async function accept(terms: ConsentTextResponse) {
    busy = true;
    error = null;
    try {
      await api.grantConsent({ kind: TERMS_CONSENT, version: terms.version, locale: terms.locale, textSha256: terms.textSha256, ageConfirmed: true });
      await invalidateAll();
    } catch (err) {
      console.error('[terms] aceptación fallida:', err);
      const changed = apiErrorCode(err) === ACCOUNT_ERRORS.consentTextChanged;
      error = changed ? m.consent_text_changed() : m.error_generic();
      if (changed) await load();
    } finally {
      busy = false;
    }
  }
</script>

<main class="view">
  <section class="card">
    <h1>{status === 'changed' ? m.terms_gate_title_changed() : m.terms_gate_title_new()}</h1>
    <p>{status === 'changed' ? m.terms_gate_body_changed() : m.terms_gate_body_new()}</p>
    <p class="links"><a href={TERMS_PATH}>{m.legal_terms_link()}</a> <a href={PRIVACY_PATH}>{m.legal_privacy_link()}</a></p>
    <label class="check"><input type="checkbox" bind:checked={adult} disabled={busy} /> {m.terms_age_statement()}</label>
    <button type="button" class="button" onclick={() => accept(served!)} disabled={busy || !adult || !served}>{m.terms_gate_accept()}</button>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <p class="muted small">{m.terms_gate_decline()} <a href={SETTINGS_PATH}>{m.tab_settings()}</a>.</p>
  </section>
</main>

<style>
  .card {
    display: grid;
    gap: var(--sp-3);
    justify-items: start;
  }
  .links {
    display: flex;
    gap: var(--sp-4);
  }
  .check {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
  }
  .small {
    font-size: 0.85rem;
  }
</style>
