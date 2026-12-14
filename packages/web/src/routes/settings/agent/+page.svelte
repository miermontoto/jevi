<script lang="ts">
  // /settings/agent: el consentimiento de ia y el asistente de vinculación. el ordenador se vincula con un comando
  // (duckhunt-runner) y queda pending hasta «este es mi ordenador»; cada máquina enseña versión, si está en línea, lo
  // que le falta y con qué cuenta trabaja (banner si usa credenciales de api). el ping prueba el camino entero
  import { invalidate } from '$app/navigation';
  import { SIMULATED_BACKENDS, type AgentError, type AgentMachineView, type SimulatedBackend } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode } from '$lib/api';
  import { AGENT_ERROR_TEXT, AGENT_POLL_MS, providerName } from '$lib/agent';
  import { getLocale } from '$lib/i18n';
  import { AGENT_DEPENDENCY } from '$lib/paths';
  import AiConsent from '$lib/components/AiConsent.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let busy = $state(false);
  let error = $state<string | null>(null);
  let copied = $state(false);

  const COPIED_MS = 2_000;
  const DATE_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };
  const dateTime = new Intl.DateTimeFormat(getLocale(), DATE_FORMAT);
  const SIMULATE_LABELS: Record<SimulatedBackend, () => string> = {
    subscription: m.agent_simulate_subscription,
    api_key: m.agent_simulate_api_key,
    outdated: m.agent_simulate_outdated,
  };

  const agent = $derived(data.agent);
  const machines = $derived(agent?.machines ?? []);
  const canPing = $derived(machines.some((machine) => machine.confirmed && !machine.paused && !machine.missingFeatures.length));
  // la máquina recién vinculada o el ping llegan solos: se sondea mientras se espera algo
  const waiting = $derived(!!agent?.aiConsent && (!machines.length || machines.some((machine) => !machine.confirmed) || agent.ping?.status === 'waiting'));

  $effect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void invalidate(AGENT_DEPENDENCY), AGENT_POLL_MS);
    return () => clearInterval(timer);
  });

  async function run(what: string, task: () => Promise<unknown>) {
    busy = true;
    error = null;
    try {
      await task();
      await invalidate(AGENT_DEPENDENCY);
    } catch (err) {
      console.error(`[agent] ${what} fallido:`, err);
      error = AGENT_ERROR_TEXT[apiErrorCode(err) as AgentError]?.() ?? m.error_generic();
    } finally {
      busy = false;
    }
  }

  async function copy(command: string) {
    await navigator.clipboard.writeText(command);
    copied = true;
    setTimeout(() => (copied = false), COPIED_MS);
  }

  function revoke(machine: AgentMachineView) {
    if (confirm(m.agent_machine_revoke_confirm())) void run('revocación', () => api.unpairMachine(machine.id));
  }

  const backendText = (machine: AgentMachineView): string => {
    if (!machine.backend) return m.agent_backend_unknown();
    const account = machine.apiKey ? m.agent_backend_api({ method: machine.backend.authMethod ?? '—' }) : m.agent_backend_subscription();
    return `${account} · ${m.agent_backend_provider({ provider: providerName(machine.backend.apiProvider) })}`;
  };
</script>

<AiConsent given={agent?.aiConsent ?? false} readonly={data.readonly} />

<section class="card">
  <h2>{m.agent_setup_title()}</h2>
  {#if !agent?.available}
    <p class="muted">{m.agent_unavailable()}</p>
  {:else if !agent.aiConsent}
    <p class="muted">{m.agent_error_ai_consent()}</p>
  {:else}
    <p>{m.agent_requirements()}</p>
    <p>{m.agent_setup_step()}</p>
    <div class="command">
      <code>{agent.setupCommand}</code>
      <button type="button" class="button secondary" onclick={() => copy(agent.setupCommand)}>{copied ? m.agent_copied() : m.agent_copy()}</button>
    </div>
    {#if agent.simulated && !data.readonly}
      <div class="simulate">
        <p class="muted">{m.agent_simulate_title()}</p>
        {#each SIMULATED_BACKENDS as backend (backend)}
          <button type="button" class="button secondary" disabled={busy} onclick={() => run('vinculación simulada', () => api.simulatePairing(backend))}>{SIMULATE_LABELS[backend]()}</button>
        {/each}
      </div>
    {/if}
  {/if}
</section>

{#if agent?.available && agent.aiConsent}
  <section class="card">
    <h2>{m.agent_machines_title()}</h2>
    <p class="muted">{m.agent_machines_limit({ max: agent.maxMachines })}</p>
    {#each machines as machine (machine.id)}
      <article class="machine">
        <div class="line">
          <strong>{machine.name ?? machine.label ?? m.pairing_notice_unknown()}</strong>
          {#if machine.paused && machine.confirmed}
            <span class="badge neutral">{m.agent_machine_paused()}</span>
          {:else}
            <span class="badge" class:neutral={!machine.online}>{machine.online ? m.agent_machine_online() : m.agent_machine_offline({ when: dateTime.format(machine.lastSeenAt) })}</span>
          {/if}
        </div>
        <p class="muted small">
          {#if machine.version}{m.agent_machine_version({ version: machine.version })} ·{/if}
          {backendText(machine)}
        </p>
        {#if !machine.confirmed}
          <p class="notice">{m.agent_machine_pending()}</p>
          {#if !data.readonly}
            <button type="button" class="button" disabled={busy} onclick={() => run('confirmación', () => api.confirmMachine(machine.id))}>{m.agent_machine_confirm()}</button>
          {/if}
        {/if}
        {#if machine.missingFeatures.length}<p class="notice" role="alert">{m.agent_machine_upgrade()}</p>{/if}
        {#if machine.apiKey}<p class="notice" role="alert">{m.agent_api_key_banner()}</p>{/if}
        {#if !data.readonly}
          <button type="button" class="button secondary" disabled={busy} onclick={() => revoke(machine)}>{m.agent_machine_revoke()}</button>
        {/if}
      </article>
    {:else}
      <p class="muted">{m.agent_machines_empty()}</p>
    {/each}

    {#if canPing && !data.readonly}
      <button type="button" class="button secondary" disabled={busy || agent.ping?.status === 'waiting'} onclick={() => run('ping', api.pingAgent)}>{m.agent_ping()}</button>
    {/if}
    {#if agent.ping?.status === 'waiting'}
      <p class="muted" role="status">{m.agent_ping_waiting()}</p>
    {:else if agent.ping?.status === 'done'}
      <p role="status">{m.agent_ping_done()} <q>{agent.ping.reply}</q></p>
    {:else if agent.ping?.status === 'failed'}
      <p class="notice" role="alert">{m.agent_ping_failed()}</p>
    {/if}
  </section>
{/if}

{#if error}<p class="error" role="alert">{error}</p>{/if}

<style>
  .command {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
    align-items: center;
  }
  .command code {
    flex: 1;
    overflow-wrap: anywhere;
  }
  .simulate {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
    align-items: center;
  }
  .machine {
    display: grid;
    gap: var(--sp-2);
    padding-block: var(--sp-2);
    border-top: 1px solid var(--rule);
  }
  .line {
    display: flex;
    justify-content: space-between;
    gap: var(--sp-3);
  }
  .small {
    font-size: 0.85rem;
  }
</style>
