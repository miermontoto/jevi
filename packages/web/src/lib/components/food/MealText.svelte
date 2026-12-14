<script lang="ts">
  // lo comido en una frase («200 g de arroz, 2 huevos y un yogur»): la api lo parte sin ia en líneas con sus
  // candidatas y gramos; cada línea se corrige (alimento, gramos o quitarla) y nada se registra hasta confirmar
  import { GRAMS_PER_100, MEAL_TEXT_MAX_CHARS, type MealItemInput, type MealTextLine, type MealTextOption } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { grams as gramsLabel, kcal, parseAmount, SOURCE_LABELS } from '$lib/nutrition';

  let {
    busy,
    run,
    onLog,
  }: {
    busy: boolean;
    run: (what: string, task: () => Promise<void>) => Promise<void>;
    onLog: (items: MealItemInput[]) => void;
  } = $props();

  interface Draft {
    key: number;
    line: MealTextLine;
    pick: number | null;
    amount: string;
  }

  let text = $state('');
  let drafts = $state<Draft[] | null>(null);

  const optionOf = (draft: Draft): MealTextOption | null => (draft.pick === null ? null : (draft.line.options[draft.pick] ?? null));
  const gramsOf = (draft: Draft): number | null => {
    const value = parseAmount(draft.amount);
    return value && value > 0 ? value : null;
  };
  const lineKcal = (draft: Draft): number | null => {
    const [option, grams] = [optionOf(draft), gramsOf(draft)];
    return option && grams ? (option.food.per100.kcal * grams) / GRAMS_PER_100 : null;
  };
  const ready = $derived(!!drafts?.length && drafts.every((draft) => optionOf(draft) && gramsOf(draft)));
  const total = $derived((drafts ?? []).reduce((sum, draft) => sum + (lineKcal(draft) ?? 0), 0));

  const amountOf = (option: MealTextOption | null) => (option?.grams ? String(option.grams) : '');

  function read(event: SubmitEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    void run('texto de la comida', async () => {
      const { lines } = await api.parseMealText(text);
      drafts = lines.map((line, key) => {
        const pick = line.resolved ? 0 : null;
        return { key, line, pick, amount: amountOf(pick === null ? null : (line.options[pick] ?? null)) };
      });
    });
  }

  function choose(draft: Draft) {
    draft.amount = amountOf(optionOf(draft));
  }

  const remove = (draft: Draft) => (drafts = drafts?.filter((other) => other.key !== draft.key) ?? null);

  function log() {
    if (!drafts || !ready) return;
    onLog(
      drafts.map((draft): MealItemInput => {
        const option = optionOf(draft)!;
        const grams = gramsOf(draft)!;
        return { ref: option.food.ref, grams, basis: grams === option.grams ? option.basis : 'grams' };
      }),
    );
  }
</script>

<div class="text">
  <h2>{m.meal_text_title()}</h2>
  <form class="form" onsubmit={read}>
    <label>
      <span>{m.meal_text_label()}</span>
      <textarea rows="3" maxlength={MEAL_TEXT_MAX_CHARS} placeholder={m.meal_text_placeholder()} bind:value={text}></textarea>
    </label>
    <p class="muted small">{m.meal_text_hint()}</p>
    <button class="button secondary" type="submit" disabled={busy || !text.trim()}>{m.meal_text_read()}</button>
  </form>

  {#if drafts}
    {#if drafts.length}
      <ul class="lines">
        {#each drafts as draft (draft.key)}
          <li>
            <div class="line">
              <span class="muted">{draft.line.text}</span>
              <button type="button" class="link" onclick={() => remove(draft)}>{m.action_remove()}</button>
            </div>
            {#if draft.line.options.length}
              <div class="row">
                <select aria-label={m.meal_text_pick()} bind:value={draft.pick} onchange={() => choose(draft)}>
                  <option value={null} disabled>{m.meal_text_pick()}</option>
                  {#each draft.line.options as option, i (option.food.ref)}
                    <option value={i}>{option.food.name}{option.food.brand ? ` · ${option.food.brand}` : ''} ({SOURCE_LABELS[option.food.source]()})</option>
                  {/each}
                </select>
                <input type="text" inputmode="decimal" autocomplete="off" aria-label={m.food_amount()} placeholder={m.food_amount()} bind:value={draft.amount} />
              </div>
              {#if lineKcal(draft) !== null}
                <span class="muted small">{gramsLabel(gramsOf(draft))} · {kcal(lineKcal(draft)!)}</span>
              {:else}
                <span class="notice small">{m.meal_text_unresolved()}</span>
              {/if}
            {:else}
              <span class="notice small">{m.meal_text_no_match()}</span>
            {/if}
          </li>
        {/each}
      </ul>
      <p><strong>{kcal(total)}</strong></p>
      {#if !ready}<p class="muted small">{m.meal_text_incomplete()}</p>{/if}
      <button type="button" class="button" disabled={busy || !ready} onclick={log}>{m.meal_text_log()}</button>
    {:else}
      <p class="muted">{m.meal_text_empty()}</p>
    {/if}
  {/if}
</div>

<style>
  .text,
  .form,
  .lines {
    display: grid;
    gap: var(--sp-3);
  }
  label {
    display: grid;
    gap: var(--sp-1);
  }
  .lines {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .lines li {
    display: grid;
    gap: var(--sp-1);
    padding-bottom: var(--sp-2);
    border-bottom: 1px solid var(--rule);
  }
  .line,
  .row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--sp-2);
  }
  .row select {
    flex: 1;
    min-width: 0;
  }
  .row input {
    max-width: 7em;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    font-size: 0.85rem;
    cursor: pointer;
  }
  .small {
    font-size: 0.85rem;
  }
</style>
