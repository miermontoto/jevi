<script lang="ts">
  // estimar una comida con el agente del titular: se describe por texto o dictado del teclado, o con una foto (que se
  // re-codifica aquí a jpeg sin metadatos) y una nota opcional; su ordenador propone alimentos y gramos (jevi calcula
  // los nutrientes) y se revisa en su tarjeta. nada cuenta hasta registrarla. mientras una espera, el día se recarga solo.
  // en solo lectura (el escaparate) solo se ven las que hay
  import { untrack } from 'svelte';
  import { invalidate } from '$app/navigation';
  import { MEAL_INPUT_MAX_CHARS, MEAL_SLOTS, type AgentError, type MealEstimateView, type MealSlot } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode } from '$lib/api';
  import { AGENT_ERROR_TEXT, AGENT_POLL_MS } from '$lib/agent';
  import { shrinkPhoto } from '$lib/runner';
  import { defaultSlot, SLOT_LABELS, today } from '$lib/nutrition';
  import { AGENT_SETTINGS_PATH, DAY_DEPENDENCY } from '$lib/paths';
  import ProposalCard from './ProposalCard.svelte';

  let { date, estimates, ready, readonly = false }: { date: string; estimates: MealEstimateView[]; ready: boolean; readonly?: boolean } = $props();

  const OTHER_DAY_SLOT: MealSlot = 'lunch';
  const SEPARATOR = ' · ';
  const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif';

  let text = $state('');
  let dictated = $state(false);
  let photo = $state<File | null>(null);
  let picker = $state<HTMLInputElement>();
  let slot = $state<MealSlot>(untrack(() => (date === today() ? defaultSlot() : OTHER_DAY_SLOT)));
  let busy = $state(false);
  let error = $state<string | null>(null);

  const waiting = $derived(estimates.some((estimate) => estimate.status === 'estimating'));
  $effect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void invalidate(DAY_DEPENDENCY), AGENT_POLL_MS);
    return () => clearInterval(timer);
  });

  async function run(what: string, task: () => Promise<unknown>) {
    busy = true;
    error = null;
    try {
      await task();
      await invalidate(DAY_DEPENDENCY);
    } catch (err) {
      console.error(`[estimate] ${what} fallido:`, err);
      error = AGENT_ERROR_TEXT[apiErrorCode(err) as AgentError]?.() ?? m.error_generic();
    } finally {
      busy = false;
    }
  }

  function clearPhoto() {
    photo = null;
    if (picker) picker.value = '';
  }

  function request(event: SubmitEvent) {
    event.preventDefault();
    const description = text.trim();
    if (!description && !photo) return;
    void run('petición', async () => {
      if (photo) await api.requestMealPhotoEstimate({ localDate: date, slot, ...(description ? { text: description } : {}) }, await shrinkPhoto(photo));
      else await api.requestMealEstimate({ localDate: date, slot, input: dictated ? 'voice' : 'text', text: description });
      text = '';
      clearPhoto();
    });
  }
</script>

<section class="card">
  <h2>{m.estimate_title()}</h2>
  {#if ready && !readonly}
    <form class="request" onsubmit={request}>
      <p class="muted small">{m.estimate_hint()}</p>
      <textarea rows="2" maxlength={MEAL_INPUT_MAX_CHARS} aria-label={m.estimate_text()} placeholder={m.estimate_text()} bind:value={text}></textarea>
      <div class="row">
        <label class="button secondary">
          {m.estimate_photo_add()}
          <input class="visually-hidden" type="file" accept={PHOTO_ACCEPT} capture="environment" bind:this={picker} onchange={() => (photo = picker?.files?.[0] ?? null)} />
        </label>
        {#if photo}
          <span class="muted small">{m.estimate_photo_ready()}</span>
          <button type="button" class="button secondary" onclick={clearPhoto}>{m.estimate_photo_remove()}</button>
        {/if}
      </div>
      <div class="row">
        <select aria-label={m.food_add_to()} bind:value={slot}>
          {#each MEAL_SLOTS as option (option)}<option value={option}>{SLOT_LABELS[option]()}</option>{/each}
        </select>
        {#if !photo}<label class="check"><input type="checkbox" bind:checked={dictated} /> {m.estimate_dictated()}</label>{/if}
        <button class="button" type="submit" disabled={busy || (!text.trim() && !photo)}>{m.estimate_submit()}</button>
      </div>
    </form>
  {:else if !readonly}
    <p class="muted small">{m.estimate_setup()} <a href={AGENT_SETTINGS_PATH}>{m.estimate_settings_link()}</a></p>
  {/if}

  {#each estimates as estimate (estimate.id)}
    <article class="estimate">
      <p class="muted small">
        {SLOT_LABELS[estimate.slot]()}{#if estimate.input === 'photo'}{SEPARATOR}{m.estimate_photo_label()}{/if}{#if estimate.text}{SEPARATOR}<q>{estimate.text}</q>{/if}
      </p>
      {#if estimate.status === 'estimating'}
        <p role="status">{m.estimate_waiting()}</p>
      {:else if estimate.status === 'expired'}
        <p class="notice">{estimate.proposal ? m.estimate_stale() : m.estimate_expired()}</p>
      {:else if estimate.proposal}
        <ProposalCard {estimate} proposal={estimate.proposal} {busy} {readonly} onConfirm={(body) => run('confirmación', () => api.confirmMealEstimate(estimate.id, body))} />
      {/if}
      {#if !readonly}
        <div class="row">
          <button type="button" class="button secondary" disabled={busy} onclick={() => run('descarte', () => api.discardMealEstimate(estimate.id))}>{m.estimate_discard()}</button>
        </div>
      {/if}
    </article>
  {/each}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
  .request,
  .estimate {
    display: grid;
    gap: var(--sp-2);
  }
  .estimate {
    padding-top: var(--sp-3);
    border-top: 1px solid var(--rule);
  }
  textarea {
    width: 100%;
    padding: var(--sp-2) var(--sp-3);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    resize: vertical;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
    align-items: center;
  }
  .row input,
  .row select {
    width: auto;
    max-width: 9em;
  }
  .check {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
  }
  .small {
    font-size: 0.85rem;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
</style>
