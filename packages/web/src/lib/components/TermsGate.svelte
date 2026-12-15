<script lang="ts">
  // las condiciones de uso, antes de nada (y otra vez si cambian): el documento que sirve la api, entero y con scroll
  // (lo que se ve es lo que se acepta, aunque el bundle de la pwa sea viejo), los enlaces a él y a la privacidad, la
  // casilla de la edad (su texto, la última línea servida) y aceptar con su sha256 (si cambió entretanto, 409 y se
  // vuelve a pedir); ajustes sigue abierto para reducir el tratamiento sin aceptarlas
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
    {#if served}
      <div class="document" role="region" aria-label={m.legal_terms_title()}>
        {#each served.paragraphs.slice(0, -1) as paragraph, i (i)}<p>{paragraph}</p>{/each}
      </div>
      <label class="check"><input type="checkbox" bind:checked={adult} disabled={busy} /> {served.paragraphs.at(-1)}</label>
    {/if}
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
  .document {
    display: grid;
    gap: var(--sp-2);
    max-height: 40dvh;
    overflow-y: auto;
    padding: var(--sp-3);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    font-size: 0.9rem;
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
