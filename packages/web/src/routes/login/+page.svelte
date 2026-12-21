<script lang="ts">
  // login solo con mier id: el enlace va a la api (navegación completa, no del router de la spa) y vuelve a ?next. con
  // el escaparate abierto, ver la demo abre una sesión de solo lectura de la cuenta sintética
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { LOGIN_ERRORS, NUTRITION_ERRORS, safeOwnPath, type LoginError } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode } from '$lib/api';
  import { ACCOUNT_DELETED_PARAM, HOME_PATH, LEGAL_NOTICE_PATH, LICENCES_PATH, OIDC_LOGIN_PATH, PRIVACY_PATH, TERMS_PATH } from '$lib/paths';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let opening = $state(false);
  let demoError = $state<string | null>(null);

  const ERROR_TEXT: Record<LoginError, () => string> = {
    oidc: m.login_error_oidc,
    unconfigured: m.login_error_unconfigured,
  };

  const href = $derived(`${OIDC_LOGIN_PATH}?returnTo=${encodeURIComponent(safeOwnPath(page.url.searchParams.get('next'), location.origin))}`);
  const error = $derived(LOGIN_ERRORS.find((code) => code === page.url.searchParams.get('error')) ?? null);
  const deleted = $derived(page.url.searchParams.has(ACCOUNT_DELETED_PARAM));

  async function viewDemo() {
    opening = true;
    demoError = null;
    try {
      await api.startDemo();
      await goto(HOME_PATH, { invalidateAll: true });
    } catch (err) {
      console.error('[login] demo no abierta:', err);
      demoError = apiErrorCode(err) === NUTRITION_ERRORS.rateLimited ? m.demo_rate_limited() : m.demo_unavailable();
    } finally {
      opening = false;
    }
  }
</script>

<svelte:head><title>{m.login_title()} · {m.app_name()}</title></svelte:head>

<main class="login">
  <header>
    <h1>{m.app_name()} <span class="badge">{m.app_beta()}</span></h1>
    <p class="muted">{m.app_tagline()}</p>
  </header>
  {#if error}<p class="error" role="alert">{ERROR_TEXT[error]()}</p>{/if}
  {#if deleted}<p class="muted" role="status">{m.account_deleted()}</p>{/if}
  <a class="button" {href} data-sveltekit-reload>{m.login_button()}</a>
  {#if data.demo}
    <button type="button" class="button secondary" disabled={opening} onclick={viewDemo}>{m.demo_view()}</button>
    {#if demoError}<p class="error" role="alert">{demoError}</p>{/if}
  {/if}
  <nav class="legal">
    <a href={TERMS_PATH}>{m.legal_terms_link()}</a>
    <a href={PRIVACY_PATH}>{m.legal_privacy_link()}</a>
    <a href={LEGAL_NOTICE_PATH}>{m.legal_notice_link()}</a>
    <a href={LICENCES_PATH}>{m.legal_licences_link()}</a>
  </nav>
</main>

<style>
  .login {
    display: grid;
    align-content: center;
    gap: var(--sp-6);
    width: min(100%, 360px);
    min-height: 100dvh;
    margin: 0 auto;
    padding: max(var(--sp-6), var(--safe-top)) var(--sp-4) max(var(--sp-6), var(--safe-bottom));
  }
  header {
    display: grid;
    gap: var(--sp-2);
    text-align: center;
  }
  h1 {
    font-size: 2.5rem;
    letter-spacing: -0.03em;
  }
  .legal {
    display: flex;
    justify-content: center;
    gap: var(--sp-4);
    font-size: 0.85rem;
  }
</style>
