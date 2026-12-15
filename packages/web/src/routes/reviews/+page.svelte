<script lang="ts">
  // /reviews: la revisión semanal calculada en código: objetivo, peso y su ritmo, gasto (kalman) con su banda y estado,
  // ingesta, objetivos de esta semana y de la siguiente con los propios, las anclas, la revisión con el agente del
  // titular (opcional), el resumen de entreno y el perfil corporal del prior, con el aviso de bienestar tras los
  // objetivos; sin el consentimiento de salud, el que lo pide
  import { TARGETS_LIMITS, type MacroTargets } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { TRAINING_PATH } from '$lib/paths';
  import { decimal, grams, kcal } from '$lib/nutrition';
  import { ANCHOR_LABELS, goalOf, PAUSE_LABELS, signed, TDEE_LABELS, WEEK_PARAM } from '$lib/metrics';
  import { LOW_INTAKE_DAYS } from '$lib/constants';
  import HealthConsent from '$lib/components/HealthConsent.svelte';
  import WeekNav from '$lib/components/metrics/WeekNav.svelte';
  import GoalForm from '$lib/components/metrics/GoalForm.svelte';
  import ProfileForm from '$lib/components/metrics/ProfileForm.svelte';
  import TargetsForm from '$lib/components/metrics/TargetsForm.svelte';
  import WeeklyReview from '$lib/components/metrics/WeeklyReview.svelte';
  import WellbeingNotice from '$lib/components/WellbeingNotice.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const SCORE_MAX = 5;
  const fields = $derived(data.bundle?.fields ?? null);
  const tdee = $derived(fields?.tdee?.value ?? null);
  const intake = $derived(fields?.intake?.value ?? null);
  const targets = $derived(fields?.targets?.value ?? null);
  const next = $derived(fields?.nextTargets?.value ?? null);
  const training = $derived(fields?.training?.value ?? null);
  // el suelo de energía de la semana (sin objetivos aún, el mínimo que jevi admite para unos propios)
  const floor = $derived(targets?.floorKcal ?? TARGETS_LIMITS.minKcal);
  const lowIntake = $derived((intake?.days.filter((day) => day.status === 'complete' && day.kcal !== null && day.kcal < floor).length ?? 0) >= LOW_INTAKE_DAYS);
</script>

<svelte:head><title>{m.tab_reviews()} · {m.app_name()}</title></svelte:head>

{#snippet macros(t: MacroTargets)}
  <p><strong class="big">{kcal(t.kcal)}</strong></p>
  <dl class="macros">
    <div><dt class="muted">{m.macro_protein()}</dt><dd>{grams(t.proteinG)}</dd></div>
    <div><dt class="muted">{m.macro_carbs()}</dt><dd>{grams(t.carbsG)}</dd></div>
    <div><dt class="muted">{m.macro_fat()}</dt><dd>{grams(t.fatG)}</dd></div>
  </dl>
  {#if t.floored}<p class="muted small">{m.reviews_floored({ kcal: kcal(t.floorKcal) })}</p>{/if}
  {#if t.stepCapped}<p class="muted small">{m.reviews_step_capped()}</p>{/if}
{/snippet}

<h1>{m.tab_reviews()}</h1>
<p class="muted">{m.reviews_body()}</p>

{#if !fields}
  <p>{m.health_consent_needed()}</p>
  <HealthConsent readonly={data.readonly} />
{:else}
  <WeekNav week={data.week} />
  <GoalForm goal={goalOf(data.goal)} readonly={data.readonly} />

  <section class="card">
    <h2>{m.reviews_weight_title()}</h2>
    {#if fields.weight}<p><strong class="big">{m.reviews_trend({ kg: decimal(fields.weight.value.trendKg) })}</strong></p>{/if}
    {#if fields.weightSlope}
      <p>{m.reviews_slope({ kg: signed(fields.weightSlope.value.kgPerWeek), pct: signed(fields.weightSlope.value.pctPerWeek) })}</p>
    {:else}
      <p class="muted">{m.reviews_slope_none()}</p>
    {/if}
  </section>

  <section class="card">
    <div class="split">
      <h2>{m.reviews_energy_title()}</h2>
      {#if tdee}<span class="badge" class:neutral={tdee.status !== 'ok'}>{TDEE_LABELS[tdee.status]()}</span>{/if}
    </div>
    {#if tdee?.kcal}
      <p><strong class="big">{kcal(tdee.kcal)}</strong></p>
      {#if tdee.low !== null && tdee.high !== null}<p class="muted small">{m.reviews_tdee_range({ low: decimal(tdee.low), high: decimal(tdee.high) })}</p>{/if}
      {#if tdee.reason}<p class="muted small">{PAUSE_LABELS[tdee.reason]()}</p>{/if}
      {#if tdee.status === 'warming' && tdee.priorSource === 'mifflin'}<p class="muted small">{m.reviews_tdee_prior()}</p>{/if}
    {:else}
      <p class="muted">{m.reviews_tdee_none()}</p>
    {/if}
  </section>

  {#if intake}
    <section class="card">
      <h2>{m.reviews_intake_title()}</h2>
      <p>{m.reviews_days({ complete: intake.completeDays, partial: intake.partialDays, unlogged: intake.unloggedDays })}</p>
      {#if intake.meanKcal !== null}<p class="muted">{m.reviews_mean({ kcal: kcal(intake.meanKcal), protein: grams(intake.meanProtein) })}</p>{/if}
    </section>
  {/if}

  {#if targets}
    <section class="card">
      <h2>{m.reviews_targets_title()}</h2>
      {@render macros(targets)}
      <p class="muted small">{m.reviews_protein_range({ min: grams(targets.proteinMinG), max: grams(targets.proteinMaxG) })}</p>
      {#if next && next.kcal !== targets.kcal}
        <h3>{m.reviews_targets_next()}</h3>
        {@render macros(next)}
      {/if}
    </section>
  {/if}
  <TargetsForm targets={data.goal?.targets ?? null} computed={next ?? targets} readonly={data.readonly} />
  <WellbeingNotice {lowIntake} />

  {#if fields.anchors.length}
    <section class="card">
      <h2>{m.reviews_scores_title()}</h2>
      <ul>
        {#each fields.anchors as { value } (value.dimension)}
          <li class="split">
            <span>{ANCHOR_LABELS[value.dimension]()}</span>
            <span class="score" aria-label={m.reviews_score({ score: value.score })}>
              {#each Array.from({ length: SCORE_MAX }, (_, i) => i < value.score) as on, i (i)}<span class="dot" class:on></span>{/each}
            </span>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if data.weekly}<WeeklyReview initial={data.weekly} week={data.week} readonly={data.readonly} />{/if}

  {#if training && training.workouts > 0}
    <section class="card">
      <div class="split">
        <h2>{m.training_week_title()}</h2>
        <a href={`${TRAINING_PATH}?${WEEK_PARAM}=${data.week}`}>{m.tab_training()}</a>
      </div>
      <dl class="macros">
        <div><dt class="muted">{m.training_stat_workouts()}</dt><dd>{training.workouts}</dd></div>
        <div><dt class="muted">{m.training_stat_sets()}</dt><dd>{training.workingSets}</dd></div>
        <div><dt class="muted">{m.training_stat_minutes()}</dt><dd>{training.minutes}</dd></div>
      </dl>
    </section>
  {/if}

  {#if data.profile}<ProfileForm profile={data.profile} readonly={data.readonly} />{/if}
{/if}

<style>
  ul {
    display: grid;
    gap: var(--sp-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  h3 {
    margin: var(--sp-2) 0 0;
    font-size: 0.9rem;
  }
  .split {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--sp-4);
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
  .score {
    display: inline-flex;
    gap: var(--sp-1);
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--muted) 24%, transparent);
  }
  .dot.on {
    background: var(--accent);
  }
</style>
