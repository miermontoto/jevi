<script lang="ts">
  // la pregunta que el agente del titular espera (questions-lite del kit): sí o no, una de sus opciones o un texto
  // corto. el texto y las opciones son del agente: llegan sin caracteres de control y se pintan como texto plano.
  // contestarla reanuda el run en su ordenador; caduca a la hora que dice
  import { AGENT_ANSWER_MAX_CHARS, AGENT_ERRORS, YES_NO_ANSWERS, type AgentError, type AgentQuestionView, type YesNoAnswer } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { api, apiErrorCode } from '$lib/api';
  import { AGENT_ERROR_TEXT } from '$lib/agent';

  let { question, readonly, onanswer }: { question: AgentQuestionView; readonly: boolean; onanswer: () => unknown } = $props();

  const YES_NO_TEXT: Readonly<Record<YesNoAnswer, () => string>> = { yes: m.agent_question_yes, no: m.agent_question_no };
  const expiry = new Intl.DateTimeFormat(getLocale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' });

  let text = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  const choices = $derived(question.kind === 'yes_no' ? YES_NO_ANSWERS.map((id) => ({ id, label: YES_NO_TEXT[id]() })) : question.options);

  async function send(answer: string) {
    if (!answer) return;
    busy = true;
    error = null;
    try {
      await api.answerAgentQuestion(question.id, answer);
      await onanswer();
    } catch (err) {
      console.error('[question] respuesta fallida:', err);
      const code = apiErrorCode(err);
      error = code === AGENT_ERRORS.closed ? m.agent_question_closed() : (AGENT_ERROR_TEXT[code as AgentError]?.() ?? m.error_generic());
      // ya contestada o caducada: el estado de ahora
      if (code === AGENT_ERRORS.closed) await onanswer();
    } finally {
      busy = false;
    }
  }
</script>

<div class="question" role="group" aria-label={m.agent_question_title()}>
  <p class="muted small">{m.agent_question_title()}</p>
  <p class="text">{question.text}</p>
  {#if !readonly}
    {#if question.kind === 'text'}
      <form
        class="row"
        onsubmit={(event) => {
          event.preventDefault();
          void send(text.trim());
        }}
      >
        <input type="text" bind:value={text} maxlength={AGENT_ANSWER_MAX_CHARS} placeholder={m.agent_question_placeholder()} aria-label={m.agent_question_placeholder()} required disabled={busy} />
        <button type="submit" class="button" disabled={busy || !text.trim()}>{m.agent_question_send()}</button>
      </form>
    {:else}
      <div class="row">
        {#each choices as choice (choice.id)}
          <button type="button" class="button secondary" disabled={busy} onclick={() => send(choice.id)}>{choice.label}</button>
        {/each}
      </div>
    {/if}
  {/if}
  <p class="muted small">{m.agent_question_expires({ when: expiry.format(question.expiresAt) })}</p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<style>
  .question {
    display: grid;
    gap: var(--sp-2);
    padding: var(--sp-3);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .text {
    white-space: pre-line;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .row input {
    flex: 1;
    min-width: 12em;
  }
  .small {
    font-size: 0.85rem;
  }
</style>
