<script lang="ts">
  // un consentimiento explícito del ledger (salud, ia): se da con el texto que se muestra (su sha256 queda en el
  // registro) y se retira con confirmación; lo que borra retirarlo lo cuenta `text.withdrawConfirm`
  import { invalidateAll } from '$app/navigation';
  import { CONSENT_VERSION, type ConsentKind } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';

  interface ConsentText {
    title: string;
    given: string;
    button: string;
    withdraw: string;
    withdrawConfirm: string;
  }

  let { kind, paragraphs, text, given = false, readonly }: { kind: ConsentKind; paragraphs: string[]; text: ConsentText; given?: boolean; readonly: boolean } = $props();
  let busy = $state(false);
  let failed = $state(false);

  const PARAGRAPH_BREAK = '\n\n';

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
      await api.grantConsent({ kind, version: CONSENT_VERSION, textSha256 });
    }, 'consentimiento');

  function withdraw() {
    if (confirm(text.withdrawConfirm)) void run(() => api.withdrawConsent({ kind }), 'retirada del consentimiento');
  }
</script>

<section class="card">
  <h2>{text.title}</h2>
  {#if given}
    <p>{text.given}</p>
    <button type="button" class="button secondary" onclick={withdraw} disabled={busy || readonly}>{text.withdraw}</button>
  {:else}
    {#each paragraphs as paragraph, i (i)}<p>{paragraph}</p>{/each}
    <button type="button" class="button" onclick={grant} disabled={busy || readonly}>{text.button}</button>
  {/if}
  {#if readonly}<p class="muted">{m.settings_readonly()}</p>{/if}
  {#if failed}<p class="error" role="alert">{m.error_generic()}</p>{/if}
</section>
