<script lang="ts">
  // series por músculo de una semana, de más a menos, contra los umbrales de rp: la barra llega al máximo recuperable
  // (o a las series, si lo pasan) y la zona va también escrita; los músculos sin series, en una línea
  import type { MuscleVolume } from '@jevi/contracts';
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { MUSCLE_LABELS, ZONE_LABELS, ZONE_SHORT_LABELS } from '$lib/metrics';
  import { decimal } from '$lib/nutrition';

  let { volume }: { volume: MuscleVolume[] } = $props();

  const SEPARATOR = ', ';
  const worked = $derived(volume.filter((v) => v.sets > 0).sort((a, b) => b.sets - a.sets));
  const rest = $derived(volume.filter((v) => v.sets === 0).map((v) => MUSCLE_LABELS[v.muscle]().toLocaleLowerCase(getLocale())));
  const fill = ({ sets, landmarks }: MuscleVolume) => `${Math.min(100, (sets / Math.max(landmarks.mrv, sets, 1)) * 100)}%`;
</script>

<section class="card">
  <h2>{m.training_volume_title()}</h2>
  <ul>
    {#each worked as v (v.muscle)}
      <li>
        <span>{MUSCLE_LABELS[v.muscle]()}</span>
        <span class="bar"><span class="fill {v.zone}" style:width={fill(v)}></span></span>
        <span class="num">{decimal(v.sets)}</span>
        <span class="muted small" title={ZONE_LABELS[v.zone]()}>{ZONE_SHORT_LABELS[v.zone]()}</span>
      </li>
    {/each}
  </ul>
  {#if rest.length}<p class="muted small">{m.training_volume_rest({ muscles: rest.join(SEPARATOR) })}</p>{/if}
</section>

<style>
  ul {
    display: grid;
    gap: var(--sp-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: 6.5rem 1fr 2rem 5.5rem;
    align-items: center;
    gap: var(--sp-2);
  }
  .num {
    font-size: 1.15rem;
    text-align: right;
  }
  .bar {
    height: 8px;
    border-radius: 999px;
    background: var(--raised);
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--accent);
  }
  .fill.under {
    opacity: 0.4;
  }
  .fill.maintenance {
    opacity: 0.7;
  }
  .fill.high {
    background: var(--carbs);
  }
  .fill.over {
    background: var(--danger);
  }
</style>
