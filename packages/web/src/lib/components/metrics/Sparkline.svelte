<script lang="ts">
  // línea mínima de una serie (el e1rm de cada sesión): sin ejes, escalada a su propio mínimo y máximo
  let { values, label }: { values: number[]; label: string } = $props();

  const WIDTH = 120;
  const HEIGHT = 32;
  const PAD = 2;

  const points = $derived.by(() => {
    const min = Math.min(...values);
    const span = Math.max(...values) - min || 1;
    const step = values.length > 1 ? (WIDTH - 2 * PAD) / (values.length - 1) : 0;
    return values.map((v, i) => `${(PAD + i * step).toFixed(1)},${(HEIGHT - PAD - ((v - min) / span) * (HEIGHT - 2 * PAD)).toFixed(1)}`).join(' ');
  });
</script>

{#if values.length > 1}
  <svg viewBox="0 0 {WIDTH} {HEIGHT}" width={WIDTH} height={HEIGHT} role="img" aria-label={label}>
    <polyline {points} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
  </svg>
{/if}

<style>
  svg {
    color: var(--accent);
  }
</style>
