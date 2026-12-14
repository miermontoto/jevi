<script lang="ts">
  // perfil corporal del prior del tdee (mifflin–st jeor): sexo, año de nacimiento y altura, todos opcionales
  import { invalidate } from '$app/navigation';
  import { BMR_SEXES, BODY_PROFILE_LIMITS, type BmrSex, type BodyProfile } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { parseAmount, today } from '$lib/nutrition';
  import { METRICS_DEPENDENCY, metricsApi } from '$lib/metrics';

  let { profile, readonly }: { profile: BodyProfile; readonly: boolean } = $props();

  const SEX_LABELS: Record<BmrSex, () => string> = { male: m.profile_sex_male, female: m.profile_sex_female };
  const YEAR_DIGITS = 4;
  const NO_SEX = '';

  // borrador del formulario: lo guardado hasta que se edita (y de nuevo tras guardar y recargar)
  let sex = $derived<string>(profile.sex ?? NO_SEX);
  let birthYear = $derived(profile.birthYear === null ? '' : String(profile.birthYear));
  let heightCm = $derived(profile.heightCm === null ? '' : String(profile.heightCm));
  let busy = $state(false);
  let error = $state<string | null>(null);

  const maxBirthYear = Number(today().slice(0, YEAR_DIGITS)) - BODY_PROFILE_LIMITS.minAgeYears;

  async function save(event: SubmitEvent) {
    event.preventDefault();
    const year = parseAmount(birthYear);
    const height = parseAmount(heightCm);
    const validYear = year === null || (Number.isInteger(year) && year >= BODY_PROFILE_LIMITS.minBirthYear && year <= maxBirthYear);
    const validHeight = height === null || (height >= BODY_PROFILE_LIMITS.minHeightCm && height <= BODY_PROFILE_LIMITS.maxHeightCm);
    if (!validYear || !validHeight) {
      error = m.profile_invalid({ min: BODY_PROFILE_LIMITS.minHeightCm, max: BODY_PROFILE_LIMITS.maxHeightCm });
      return;
    }
    busy = true;
    error = null;
    try {
      await metricsApi.setProfile({ sex: BMR_SEXES.find((s) => s === sex) ?? null, birthYear: year, heightCm: height });
      await invalidate(METRICS_DEPENDENCY);
    } catch (err) {
      console.error('[profile] guardado fallido:', err);
      error = m.error_generic();
    } finally {
      busy = false;
    }
  }
</script>

<section class="card">
  <h2>{m.reviews_profile_title()}</h2>
  <p class="muted small">{m.reviews_profile_hint()}</p>
  <form onsubmit={save}>
    <label>
      <span>{m.profile_sex()}</span>
      <select bind:value={sex} disabled={readonly}>
        <option value={NO_SEX}>{m.profile_sex_none()}</option>
        {#each BMR_SEXES as option (option)}<option value={option}>{SEX_LABELS[option]()}</option>{/each}
      </select>
    </label>
    <label>
      <span>{m.profile_birth_year()}</span>
      <input type="text" inputmode="numeric" autocomplete="off" bind:value={birthYear} disabled={readonly} />
    </label>
    <label>
      <span>{m.profile_height()}</span>
      <input type="text" inputmode="decimal" autocomplete="off" bind:value={heightCm} disabled={readonly} />
    </label>
    {#if !readonly}<button class="button" type="submit" disabled={busy}>{m.action_save()}</button>{/if}
  </form>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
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
  .small {
    font-size: 0.85rem;
  }
  @media (max-width: 520px) {
    form {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
