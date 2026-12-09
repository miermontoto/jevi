<script lang="ts">
  // /settings/hevy: consentimiento de datos de salud (requisito para conectar), conexión oauth, estado de la sync y
  // desconexión con purga. el callback vuelve aquí con ?connected o ?error=<motivo>
  import { invalidateAll } from '$app/navigation';
  import { page } from '$app/state';
  import { CONSENT_VERSION, HEVY_CONNECTED_PARAM, HEVY_ERROR_PARAM, HEVY_RELINK_PARAM, type HevyConnectError } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, API_BASE } from '$lib/api';
  import { getLocale } from '$lib/i18n';
  import { HEVY_START_PATH } from '$lib/paths';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let busy = $state(false);
  let failed = $state(false);

  const PARAGRAPH_BREAK = '\n\n';
  const RELINK_ON = '1';
  const DATE_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };

  const errors: Record<HevyConnectError, () => string> = {
    unconfigured: m.hevy_unavailable,
    readonly: m.settings_readonly,
    consent: m.hevy_error_consent,
    denied: m.hevy_error_denied,
    state: m.hevy_error_state,
    session: m.hevy_error_session,
    exchange: m.hevy_error_exchange,
    linked_elsewhere: m.hevy_error_linked_elsewhere,
    rate_limited: m.hevy_error_rate_limited,
  };

  const status = $derived(data.hevy);
  const connection = $derived(status?.connection ?? null);
  const error = $derived(page.url.searchParams.get(HEVY_ERROR_PARAM) as HevyConnectError | null);
  const justConnected = $derived(page.url.searchParams.has(HEVY_CONNECTED_PARAM) && connection !== null);
  const startUrl = `${API_BASE}${HEVY_START_PATH}`;
  const relinkUrl = `${startUrl}?${HEVY_RELINK_PARAM}=${RELINK_ON}`;
  const dateTime = new Intl.DateTimeFormat(getLocale(), DATE_FORMAT);

  // lo que se consiente es exactamente lo que se muestra; su sha256 queda en el registro de consentimientos
  const consentParagraphs = [m.legal_privacy_health_p1(), m.legal_privacy_health_p2(), m.hevy_consent_statement()];

  async function run(task: () => Promise<void>, what: string) {
    busy = true;
    failed = false;
    try {
      await task();
      await invalidateAll();
    } catch (err) {
      console.error(`[hevy] ${what} fallido:`, err);
      failed = true;
    } finally {
      busy = false;
    }
  }

  const consent = () =>
    run(async () => {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(consentParagraphs.join(PARAGRAPH_BREAK)));
      const textSha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      await api.grantConsent({ kind: 'health_data', version: CONSENT_VERSION, textSha256 });
    }, 'consentimiento');

  function disconnect() {
    if (confirm(m.hevy_disconnect_confirm())) void run(api.disconnectHevy, 'desconexión');
  }
</script>

{#if justConnected}<p class="notice" role="status">{m.hevy_just_connected()}</p>{/if}
{#if error && errors[error]}
  <div class="notice" role="alert">
    <p>{errors[error]()}</p>
    {#if error === 'linked_elsewhere' && !data.readonly}<a href={relinkUrl} data-sveltekit-reload>{m.hevy_relink()}</a>{/if}
  </div>
{/if}

<section class="card">
  <h2>{m.settings_hevy()}</h2>
  {#if !status?.available}
    <p class="muted">{m.hevy_unavailable()}</p>
  {:else if connection}
    <dl>
      <div><dt class="muted">{m.hevy_account()}</dt><dd>{connection.username ?? '—'}</dd></div>
      <div>
        <dt class="muted">{m.hevy_last_sync()}</dt>
        <dd>{connection.lastSyncAt ? dateTime.format(connection.lastSyncAt) : m.hevy_never()}</dd>
      </div>
    </dl>
    {#if connection.status === 'broken'}
      <p class="notice" role="alert">{m.hevy_broken()}</p>
      {#if !data.readonly}<a class="button" href={startUrl} data-sveltekit-reload>{m.hevy_reconnect()}</a>{/if}
    {:else if connection.backfilling}
      <p class="muted">{m.hevy_backfilling()}</p>
    {/if}
    <button type="button" class="button secondary" onclick={disconnect} disabled={busy || data.readonly}>{m.hevy_disconnect()}</button>
  {:else if !status.healthConsent}
    <h3>{m.hevy_consent_title()}</h3>
    {#each consentParagraphs as paragraph, i (i)}<p>{paragraph}</p>{/each}
    <button type="button" class="button" onclick={consent} disabled={busy || data.readonly}>{m.hevy_consent_button()}</button>
  {:else}
    <p>{m.hevy_connect_body()}</p>
    {#if !data.readonly}<a class="button" href={startUrl} data-sveltekit-reload>{m.hevy_connect()}</a>{/if}
  {/if}
  {#if data.readonly}<p class="muted">{m.settings_readonly()}</p>{/if}
  {#if failed}<p class="error" role="alert">{m.error_generic()}</p>{/if}
</section>

<p class="muted">{m.app_tagline()}</p>

<style>
  h3 {
    margin: 0;
    font-size: 1rem;
  }
  dl {
    display: grid;
    gap: var(--sp-2);
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: var(--sp-4);
  }
  .notice {
    display: grid;
    gap: var(--sp-2);
  }
</style>
