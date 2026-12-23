<script lang="ts">
  // serie temporal de una sola línea: eje con su mínimo y su máximo, el último punto marcado y, al pasar por encima, la
  // fecha y el valor del punto más cercano. quien lo usa da los valores también en una lista
  let {
    points,
    label,
    format,
    formatDate,
    height = 132,
  }: { points: { date: string; value: number }[]; label: string; format: (value: number) => string; formatDate: (date: string) => string; height?: number } = $props();

  const PAD = { top: 12, right: 12, bottom: 22, left: 36 };
  const DOT = 4;
  const TICK_GAP = 8;

  let width = $state(0);
  let hovered = $state<number | null>(null);

  const times = $derived(points.map((p) => Date.parse(`${p.date}T00:00:00Z`)));
  const low = $derived(Math.floor(Math.min(...points.map((p) => p.value))));
  const high = $derived(Math.max(Math.ceil(Math.max(...points.map((p) => p.value))), low + 1));
  const baseline = $derived(height - PAD.bottom);
  const placed = $derived.by(() => {
    const [first = 0, last = 0] = [times[0], times.at(-1)];
    const span = last - first || 1;
    return points.map((p, i) => ({
      ...p,
      x: PAD.left + (((times[i] ?? first) - first) / span) * (width - PAD.left - PAD.right),
      y: baseline - ((p.value - low) / (high - low)) * (baseline - PAD.top),
    }));
  });
  const line = $derived(placed.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
  const area = $derived(placed.length ? `${placed[0]!.x},${baseline} ${line} ${placed.at(-1)!.x},${baseline}` : '');
  const marked = $derived(hovered === null ? placed.at(-1) : placed[hovered]);

  function track(event: PointerEvent) {
    const x = event.clientX - (event.currentTarget as SVGElement).getBoundingClientRect().left;
    hovered = placed.reduce((best, p, i) => (Math.abs(p.x - x) < Math.abs((placed[best]?.x ?? 0) - x) ? i : best), 0);
  }
</script>

<div class="chart" bind:clientWidth={width}>
  {#if width && marked}
    <svg {width} {height} role="img" aria-label={label} onpointermove={track} onpointerdown={track} onpointerleave={() => (hovered = null)}>
      {#each [high, low] as tick (tick)}
        {@const y = tick === low ? baseline : PAD.top}
        <line class="grid" x1={PAD.left} x2={width - PAD.right} y1={y} y2={y} />
        <text x={PAD.left - TICK_GAP} {y} text-anchor="end" dominant-baseline="middle">{format(tick)}</text>
      {/each}
      <polygon class="area" points={area} />
      <polyline class="line" points={line} />
      {#if hovered !== null}<line class="cross" x1={marked.x} x2={marked.x} y1={PAD.top} y2={baseline} />{/if}
      <circle class="dot" cx={marked.x} cy={marked.y} r={DOT} />
      <text x={PAD.left} y={height - 4}>{formatDate(points[0]!.date)}</text>
      <text x={width - PAD.right} y={height - 4} text-anchor="end">{formatDate(points.at(-1)!.date)}</text>
    </svg>
    {#if hovered !== null}
      <p class="tip" class:flip={marked.x > width / 2} style:left="{marked.x}px"><strong>{format(marked.value)}</strong> <span class="muted">{formatDate(marked.date)}</span></p>
    {/if}
  {/if}
</div>

<style>
  .chart {
    position: relative;
    min-height: 132px;
    touch-action: pan-y;
  }
  svg {
    display: block;
  }
  text {
    fill: var(--muted);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
  }
  .grid,
  .cross {
    stroke: var(--rule);
  }
  .cross {
    stroke: var(--muted);
  }
  .area {
    fill: var(--accent);
    opacity: 0.1;
  }
  .line {
    fill: none;
    stroke: var(--accent);
    stroke-width: 2;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .dot {
    fill: var(--accent);
    stroke: var(--surface);
    stroke-width: 2;
    paint-order: stroke;
  }
  .tip {
    position: absolute;
    top: 0;
    padding: var(--sp-1) var(--sp-2);
    border-radius: var(--radius);
    background: var(--raised);
    font-size: 0.8rem;
    white-space: nowrap;
    pointer-events: none;
    transform: translateX(var(--sp-2));
  }
  .tip.flip {
    transform: translateX(calc(-100% - var(--sp-2)));
  }
</style>
