<script lang="ts">
  // un consentimiento explícito del ledger (salud, ia): se da con el texto que sirve la api (ella calcula su sha256 y
  // lo guarda con el idioma; si cambió entretanto, 409 y se vuelve a mostrar) y el enlace a la política entera (la
  // primera capa del art. 11 de la lopdgdd), y se retira en un panel que ofrece exportar antes; lo que borra retirarlo
  // lo cuenta `text.withdrawConfirm`
  import { invalidateAll } from '$app/navigation';
  import { ACCOUNT_ERRORS, type ConsentTextKind, type ConsentTextResponse } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode } from '$lib/api';
  import { getLocale } from '$lib/i18n';
  import { PRIVACY_PATH } from '$lib/paths';
  import ExportButton from './ExportButton.svelte';

  interface ConsentText {
    title: string;
    given: string;
    button: string;
    withdraw: string;
    withdrawConfirm: string;
  }

  let { kind, text, given = false, readonly }: { kind: ConsentTextKind; text: ConsentText; given?: boolean; readonly: boolean } = $props();
  let served = $state<ConsentTextResponse | null>(null);
  let withdrawing = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function load() {
    try {
      served = await api.consentText(kind, getLocale());
    } catch (err) {
      console.error('[consent] texto no disponible:', err);
      error = m.error_generic();
    }
  }

  $effect(() => {
    if (!given) void load();
  });

  async function run(task: () => Promise<void>, what: string) {
    busy = true;
    error = null;
    try {
      await task();
      await invalidateAll();
    } catch (err) {
      console.error(`[consent] ${what} fallido:`, err);
      const changed = apiErrorCode(err) === ACCOUNT_ERRORS.consentTextChanged;
      error = changed ? m.consent_text_changed() : m.error_generic();
      if (changed) await load();
    } finally {
      busy = false;
    }
  }

  const grant = (consent: ConsentTextResponse) =>
    run(() => api.grantConsent({ kind, version: consent.version, locale: consent.locale, textSha256: consent.textSha256 }), 'consentimiento');

  const withdraw = () =>
    run(async () => {
      await api.withdrawConsent({ kind });
      withdrawing = false;
    }, 'retirada del consentimiento');
</script>

<section class="card">
  <h2>{text.title}</h2>
  {#if given}
    <p>{text.given}</p>
    {#if withdrawing}
      <p>{text.withdrawConfirm}</p>
      <div class="actions">
        <ExportButton label={m.consent_export_first()} {readonly} secondary />
        <button type="button" class="button danger" onclick={withdraw} disabled={busy || readonly}>{text.withdraw}</button>
        <button type="button" class="button secondary" onclick={() => (withdrawing = false)} disabled={busy}>{m.consent_withdraw_cancel()}</button>
      </div>
    {:else}
      <button type="button" class="button secondary" onclick={() => (withdrawing = true)} disabled={busy || readonly}>{text.withdraw}</button>
    {/if}
  {:else if served}
    {#each served.paragraphs as paragraph, i (i)}<p>{paragraph}</p>{/each}
    <p><a href={PRIVACY_PATH}>{m.legal_privacy_title()}</a></p>
    <button type="button" class="button" onclick={() => grant(served!)} disabled={busy || readonly}>{text.button}</button>
  {/if}
  {#if readonly}<p class="muted">{m.settings_readonly()}</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
</style>
