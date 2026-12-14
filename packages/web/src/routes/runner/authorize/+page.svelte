<script lang="ts">
  // el consent de un runner: quién pide vincularse (su nombre lo eligió el propio cliente, así que va entre comillas),
  // hace cuánto se registró y adónde vuelve el navegador, con el aviso de aprobar solo un comando propio. la decisión
  // devuelve un destino que se comprueba otra vez contra la política antes de navegar
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { getLocale } from '$lib/i18n';
  import { RUNNER_DECISION, runnerRedirect, type RunnerDecisionAction } from '$lib/runner';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let busy = $state(false);
  let error = $state<string | null>(null);

  // de la unidad mayor a la menor: la primera que cabe en lo transcurrido
  const AGE_UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000],
    ['second', 1_000],
  ];
  const relative = new Intl.RelativeTimeFormat(getLocale(), { numeric: 'auto' });
  const ago = (at: number): string => {
    const elapsed = Math.max(0, Date.now() - at);
    const [unit, ms] = AGE_UNITS.find(([, size]) => elapsed >= size) ?? AGE_UNITS[AGE_UNITS.length - 1]!;
    return relative.format(-Math.floor(elapsed / ms), unit);
  };

  const detail = $derived(data.detail);

  async function decide(action: RunnerDecisionAction) {
    if (!detail?.csrf) return;
    busy = true;
    error = null;
    try {
      const { redirectTo } = await api.runnerDecision({ request: detail.request, action, csrf: detail.csrf });
      const target = runnerRedirect(redirectTo);
      if (target) location.assign(target);
      else error = m.runner_consent_blocked();
    } catch (err) {
      console.error('[runner] decisión fallida:', err);
      error = m.error_generic();
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>{m.runner_consent_title()} · {m.app_name()}</title></svelte:head>

<main class="runner">
  <h1>{m.runner_consent_title()}</h1>
  {#if data.readonly}
    <p class="notice">{m.runner_consent_readonly()}</p>
  {:else if !detail?.user || !detail.csrf}
    <p class="notice">{m.runner_consent_missing()}</p>
  {:else}
    <p>{m.runner_consent_client({ name: detail.client.name ?? m.runner_consent_unnamed() })}</p>
    <p class="muted">{m.runner_consent_registered({ when: ago(detail.client.registeredAt) })}</p>
    <p class="muted">{detail.redirect.oob ? m.runner_consent_oob() : m.runner_consent_loopback({ origin: detail.redirect.origin })}</p>
    <p class="notice" role="alert">{m.runner_consent_warning()}</p>
    <div class="actions">
      <button type="button" class="button secondary" disabled={busy} onclick={() => decide(RUNNER_DECISION.deny)}>{m.runner_consent_deny()}</button>
      <button type="button" class="button" disabled={busy} onclick={() => decide(RUNNER_DECISION.approve)}>{m.runner_consent_approve()}</button>
    </div>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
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
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-2);
  }
</style>
