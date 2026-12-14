<script lang="ts">
  // los objetivos diarios propios (a mano o de una propuesta de la revisión semanal): kcal, proteína y grasa, los
  // hidratos son el resto. la api los valida con las reglas del motor y devuelve los motivos; volver a los calculados
  // los borra
  import { invalidate } from '$app/navigation';
  import { TARGETS_LIMITS, type MacroTargets, type UserTargets } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { grams, kcal, parseAmount } from '$lib/nutrition';
  import { METRICS_DEPENDENCY, metricsApi, TARGET_ISSUE_LABELS, targetIssues } from '$lib/metrics';

  let { targets, computed, readonly }: { targets: UserTargets | null; computed: MacroTargets | null; readonly: boolean } = $props();

  const SOURCE_LABELS = { manual: m.targets_source_manual, ai: m.targets_source_ai } as const;

  let editing = $state(false);
  let draftKcal = $derived(String(Math.round(targets?.kcal ?? computed?.kcal ?? 0)));
  let draftProtein = $derived(String(Math.round(targets?.proteinG ?? computed?.proteinG ?? 0)));
  let draftFat = $derived(String(Math.round(targets?.fatG ?? computed?.fatG ?? 0)));
  let busy = $state(false);
  let errors = $state<string[]>([]);

  async function run(what: string, task: () => Promise<unknown>) {
    busy = true;
    errors = [];
    try {
      await task();
      editing = false;
      await invalidate(METRICS_DEPENDENCY);
    } catch (err) {
      console.error(`[targets] ${what} fallido:`, err);
      const issues = targetIssues(err);
      errors = issues.length ? issues.map((issue) => TARGET_ISSUE_LABELS[issue]()) : [m.error_generic()];
    } finally {
      busy = false;
    }
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    const [kcalValue, proteinG, fatG] = [parseAmount(draftKcal), parseAmount(draftProtein), parseAmount(draftFat)];
    if (kcalValue === null || proteinG === null || fatG === null) {
      errors = [m.targets_invalid()];
      return;
    }
    void run('guardado', () => metricsApi.setTargets({ kcal: Math.round(kcalValue), proteinG, fatG }));
  }
</script>

<section class="card">
  <h2>{m.targets_title()}</h2>
  {#if targets}
    <p><strong class="big">{kcal(targets.kcal)}</strong> <span class="badge neutral">{SOURCE_LABELS[targets.source]()}</span></p>
    <dl class="macros">
      <div><dt class="muted">{m.macro_protein()}</dt><dd>{grams(targets.proteinG)}</dd></div>
      <div><dt class="muted">{m.macro_carbs()}</dt><dd>{grams(targets.carbsG)}</dd></div>
      <div><dt class="muted">{m.macro_fat()}</dt><dd>{grams(targets.fatG)}</dd></div>
    </dl>
  {:else}
    <p class="muted small">{m.targets_none()}</p>
  {/if}
  {#if !readonly}
    {#if editing}
      <form onsubmit={save}>
        <label><span>{m.targets_kcal()}</span><input type="text" inputmode="numeric" bind:value={draftKcal} /></label>
        <label><span>{m.targets_protein()}</span><input type="text" inputmode="decimal" bind:value={draftProtein} /></label>
        <label><span>{m.targets_fat()}</span><input type="text" inputmode="decimal" bind:value={draftFat} /></label>
        <button class="button" type="submit" disabled={busy}>{m.action_save()}</button>
      </form>
      <p class="muted small">{m.targets_hint({ min: TARGETS_LIMITS.minKcal, max: TARGETS_LIMITS.maxKcal })}</p>
    {/if}
    <div class="row">
      {#if !editing}<button type="button" class="button secondary" onclick={() => (editing = true)}>{m.targets_edit()}</button>{/if}
      {#if targets}<button type="button" class="button secondary" disabled={busy} onclick={() => run('reinicio', () => metricsApi.resetTargets())}>{m.targets_reset()}</button>{/if}
    </div>
  {/if}
  {#each errors as error (error)}<p class="error" role="alert">{error}</p>{/each}
</section>

<style>
  form {
    display: grid;
    grid-template-columns: repeat(3, 1fr) auto;
    align-items: end;
    gap: var(--sp-3);
  }
  label {
    display: grid;
    gap: var(--sp-1);
    font-size: 0.9rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .big {
    font-size: 1.6rem;
  }
  .small {
    font-size: 0.85rem;
  }
  .macros {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--sp-2);
  }
  @media (max-width: 520px) {
    form {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
