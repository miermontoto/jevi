<script lang="ts">
  // la tarjeta de la evaluación de un entreno con ia (la suya, dentro): qué hace, qué falta para pedirla (consentimiento y ordenador, o la
  // puerta de ia de hevy de este servidor) y la petición fija tras cada entreno nuevo (si este servidor la programa)
  import type { Snippet } from 'svelte';
  import { AGENT_ERRORS, type WorkoutEvaluationsResponse } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { AGENT_ERROR_TEXT } from '$lib/agent';
  import { AGENT_SETTINGS_PATH } from '$lib/paths';

  let { reviews, readonly, onchange, children }: { reviews: WorkoutEvaluationsResponse; readonly: boolean; onchange: () => Promise<unknown>; children: Snippet } = $props();

  let busy = $state(false);
  let error = $state<string | null>(null);

  async function setStanding(enabled: boolean) {
    busy = true;
    error = null;
    try {
      await api.setWorkoutStanding(enabled);
      await onchange();
    } catch (err) {
      console.error('[workout] petición fija fallida:', err);
      error = m.error_generic();
    } finally {
      busy = false;
    }
  }
</script>

<section class="card">
  <h2>{m.workout_review_title()}</h2>
  {#if reviews.blocked === AGENT_ERRORS.hevyGate}
    <p class="muted small">{AGENT_ERROR_TEXT.hevy_gate()}</p>
  {:else if reviews.blocked}
    <p class="muted small">{m.workout_review_setup()} <a href={AGENT_SETTINGS_PATH}>{m.estimate_settings_link()}</a></p>
  {/if}
  {@render children()}
  {#if reviews.scheduled && !readonly && reviews.blocked !== AGENT_ERRORS.hevyGate}
    <label class="check">
      <input type="checkbox" checked={reviews.standing} disabled={busy} onchange={(event) => setStanding(event.currentTarget.checked)} />
      {m.workout_standing()}
    </label>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
  .check {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
  }
  .small {
    font-size: 0.85rem;
  }
</style>
