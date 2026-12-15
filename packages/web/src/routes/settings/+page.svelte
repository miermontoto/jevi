<script lang="ts">
  import { goto } from '$app/navigation';
  import LanguageSwitcher from '@platform/ui/LanguageSwitcher.svelte';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { getLocale, locales, switchLanguage } from '$lib/i18n';
  import DeleteAccount from '$lib/components/DeleteAccount.svelte';
  import ExportButton from '$lib/components/ExportButton.svelte';
  import { LEGAL_NOTICE_PATH, LICENCES_PATH, LOGIN_PATH, PRIVACY_PATH, TERMS_PATH } from '$lib/paths';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let busy = $state(false);
  let failed = $state(false);

  async function logout() {
    busy = true;
    try {
      await api.logout();
      await goto(LOGIN_PATH, { invalidateAll: true });
    } catch (err) {
      console.error('[settings] logout fallido:', err);
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

<section class="card">
  <h2>{m.settings_account()}</h2>
  <dl>
    <div><dt class="muted">{m.settings_name()}</dt><dd>{data.user?.name ?? '—'}</dd></div>
    <div><dt class="muted">{m.settings_email()}</dt><dd>{data.user?.email ?? '—'}</dd></div>
  </dl>
  {#if data.readonly}<p class="muted">{m.settings_readonly()}</p>{/if}
</section>

<section class="card">
  <h2>{m.settings_language()}</h2>
  <LanguageSwitcher locale={getLocale()} {locales} onswitch={switchLanguage} />
</section>

<section class="card">
  <h2>{m.account_data_title()}</h2>
  <p class="muted">{m.account_export_body()}</p>
  <ExportButton label={m.account_export()} readonly={data.readonly} />
</section>

<section class="card">
  <h2>{m.settings_legal()}</h2>
  <nav class="links">
    <a href={TERMS_PATH}>{m.legal_terms_link()}</a>
    <a href={PRIVACY_PATH}>{m.legal_privacy_link()}</a>
    <a href={LEGAL_NOTICE_PATH}>{m.legal_notice_link()}</a>
    <a href={LICENCES_PATH}>{m.legal_licences_link()}</a>
  </nav>
</section>

<button type="button" class="button secondary" onclick={logout} disabled={busy}>{m.settings_logout()}</button>
{#if failed}<p class="error" role="alert">{m.error_generic()}</p>{/if}

<DeleteAccount readonly={data.readonly} />

<style>
  dl {
    display: grid;
    gap: var(--sp-2);
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: var(--sp-4);
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-4);
  }
</style>
