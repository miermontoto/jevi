<script lang="ts">
  // la página out-of-band del runner: el code para pegar en el terminal (con el aviso de no compartirlo), el error de
  // una vinculación que no se completó o que ya está hecha. solo enseña lo que trae su url
  import { page } from '$app/state';
  import { RUNNER_CONNECTED_FLAG, RUNNER_PAGE_PARAM } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { AGENT_SETTINGS_PATH } from '$lib/paths';

  const COPIED_MS = 2_000;
  // un enlace ajeno no pone texto libre en la página: solo un code o un código de error de oauth con su forma
  const CODE_RE = /^[\w-]{1,256}$/;
  const OAUTH_ERROR_RE = /^[a-z_]{1,64}$/;
  let copied = $state(false);

  const params = $derived(page.url.searchParams);
  const shaped = (value: string | null, re: RegExp): string | null => (value !== null && re.test(value) ? value : null);
  const code = $derived(shaped(params.get(RUNNER_PAGE_PARAM.code), CODE_RE));
  const error = $derived(params.has(RUNNER_PAGE_PARAM.error) ? (shaped(params.get(RUNNER_PAGE_PARAM.error), OAUTH_ERROR_RE) ?? m.error_generic()) : null);
  const connected = $derived(params.get(RUNNER_PAGE_PARAM.connected) === RUNNER_CONNECTED_FLAG);

  async function copy(text: string) {
    await navigator.clipboard.writeText(text);
    copied = true;
    setTimeout(() => (copied = false), COPIED_MS);
  }
</script>

<svelte:head><title>{m.runner_code_title()} · {m.app_name()}</title></svelte:head>

<main class="runner">
  <h1>{m.runner_code_title()}</h1>
  {#if error}
    <p class="error" role="alert">{m.runner_code_error({ error })}</p>
  {:else if connected}
    <p>{m.runner_code_connected()}</p>
  {:else if code}
    <p>{m.runner_code_hint()}</p>
    <div class="code">
      <code>{code}</code>
      <button type="button" class="button secondary" onclick={() => copy(code)}>{copied ? m.agent_copied() : m.agent_copy()}</button>
    </div>
    <p class="notice" role="alert">{m.runner_code_warning()}</p>
  {/if}
  {#if !error}<p class="muted">{m.runner_code_next()} <a href={AGENT_SETTINGS_PATH}>{m.runner_code_settings()}</a></p>{/if}
</main>

<style>
  .runner {
    display: grid;
    align-content: center;
    gap: var(--sp-4);
    width: min(100%, 440px);
    min-height: 100dvh;
    margin: 0 auto;
    padding: max(var(--sp-6), var(--safe-top)) var(--sp-4) max(var(--sp-6), var(--safe-bottom));
  }
  .code {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
  }
  code {
    flex: 1;
    padding: var(--sp-2) var(--sp-3);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    overflow-wrap: anywhere;
    user-select: all;
  }
</style>
