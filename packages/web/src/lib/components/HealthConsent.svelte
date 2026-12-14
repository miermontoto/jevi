<script lang="ts">
  // consentimiento de datos de salud (rgpd art. 9): se da en ajustes de hevy, y en hoy y comida mientras falta; se
  // retira en ajustes, lo que desconecta hevy y purga lo derivado y lo registrado de comida y peso
  import { invalidateAll } from '$app/navigation';
  import { CONSENT_VERSION, HEALTH_DATA_CONSENT } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';

  let { given = false, readonly }: { given?: boolean; readonly: boolean } = $props();
  let busy = $state(false);
  let failed = $state(false);

  const PARAGRAPH_BREAK = '\n\n';
  // lo que se consiente es exactamente lo que se muestra; su sha256 queda en el registro de consentimientos
  const paragraphs = [m.legal_privacy_health_p1(), m.legal_privacy_health_p2(), m.hevy_consent_statement()];

  async function run(task: () => Promise<void>, what: string) {
    busy = true;
    failed = false;
    try {
      await task();
      await invalidateAll();
    } catch (err) {
      console.error(`[consent] ${what} fallido:`, err);
      failed = true;
    } finally {
      busy = false;
    }
  }

  const grant = () =>
    run(async () => {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(paragraphs.join(PARAGRAPH_BREAK)));
      const textSha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      await api.grantConsent({ kind: HEALTH_DATA_CONSENT, version: CONSENT_VERSION, textSha256 });
    }, 'consentimiento');

  function withdraw() {
    if (confirm(m.hevy_consent_withdraw_confirm())) void run(() => api.withdrawConsent({ kind: HEALTH_DATA_CONSENT }), 'retirada del consentimiento');
  }
</script>

<section class="card">
  <h2>{m.hevy_consent_title()}</h2>
  {#if given}
    <p>{m.hevy_consent_given()}</p>
    <button type="button" class="button secondary" onclick={withdraw} disabled={busy || readonly}>{m.hevy_consent_withdraw()}</button>
  {:else}
    {#each paragraphs as paragraph, i (i)}<p>{paragraph}</p>{/each}
    <button type="button" class="button" onclick={grant} disabled={busy || readonly}>{m.hevy_consent_button()}</button>
  {/if}
  {#if readonly}<p class="muted">{m.settings_readonly()}</p>{/if}
  {#if failed}<p class="error" role="alert">{m.error_generic()}</p>{/if}
</section>
