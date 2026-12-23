<script lang="ts">
  // medidor circular de un valor contra su tope, con lo que diga el centro; pasado el tope se queda lleno
  import type { Snippet } from 'svelte';

  let { value, max, label, children }: { value: number; max: number | null; label: string; children: Snippet } = $props();

  const SIZE = 160;
  const STROKE = 13;
  const RADIUS = (SIZE - STROKE) / 2;
  const LENGTH = 2 * Math.PI * RADIUS;

  const ratio = $derived(max ? Math.min(Math.max(value / max, 0), 1) : 0);
</script>

<div class="ring">
  <svg viewBox="0 0 {SIZE} {SIZE}" role="img" aria-label={label}>
    <circle class="track" cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} stroke-width={STROKE} />
    {#if ratio > 0}
      <circle class="fill" cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} stroke-width={STROKE} stroke-dasharray="{ratio * LENGTH} {LENGTH}" />
    {/if}
  </svg>
  <div class="center">{@render children()}</div>
</div>

<style>
  .ring {
    display: grid;
    width: min(100%, 160px);
  }
  .ring > * {
    grid-area: 1 / 1;
  }
  svg {
    width: 100%;
    transform: rotate(-90deg);
  }
  circle {
    fill: none;
  }
  .track {
    stroke: color-mix(in srgb, var(--accent) 18%, transparent);
  }
  .fill {
    stroke: var(--accent);
    stroke-linecap: round;
    transition: stroke-dasharray 0.5s ease-out;
  }
  .center {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: var(--sp-1);
    text-align: center;
  }
</style>
