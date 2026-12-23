<script lang="ts">
  // lo que la doble progresión ya deja subir en la próxima sesión, con la carga de ahora y la nueva; en entreno, todo y
  // también lo que espera, con su motivo
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { Progression } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { progressionText } from '$lib/metrics';
  import { decimal } from '$lib/nutrition';
  import { exerciseHref, TRAINING_PATH } from '$lib/paths';

  let { ready, holds = null }: { ready: Progression[]; holds?: Progression[] | null } = $props();

  const SHOWN = 4;
  const shown = $derived(holds ? ready : ready.slice(0, SHOWN));
  const hidden = $derived(ready.length - shown.length);
</script>

<section class="card">
  <div class="card-head">
    <h2>{m.today_next_title()}</h2>
    {#if hidden > 0}<a href={TRAINING_PATH}>{m.today_next_more({ count: hidden })}<ChevronRight size={18} aria-hidden="true" /></a>{/if}
  </div>
  {#if ready.length}
    <ul>
      {#each shown as item (item.templateId)}
        <li>
          <span class="name"><a href={exerciseHref(item.templateId)}><strong>{item.title}</strong></a><span class="muted small">{m.training_rep_range({ min: item.repMin, max: item.repMax })}</span></span>
          {#if item.action === 'add_load' && item.fromKg !== null && item.toKg !== null}
            <span class="load num"><span class="muted">{decimal(item.fromKg)}</span><ArrowRight size={16} aria-hidden="true" /><span>{m.weight_value({ kg: decimal(item.toKg) })}</span></span>
          {:else}
            <span class="hint small">{progressionText(item)}</span>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="muted">{m.today_next_empty()}</p>
  {/if}
  {#if holds?.length}
    <details>
      <summary>{m.training_holds({ count: holds.length })}</summary>
      <ul>
        {#each holds as item (item.templateId)}
          <li><span class="name"><a href={exerciseHref(item.templateId)}><strong>{item.title}</strong></a><span class="muted small">{progressionText(item)}</span></span></li>
        {/each}
      </ul>
    </details>
  {/if}
</section>

<style>
  ul {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--sp-3);
    padding-block: var(--sp-3);
    border-top: 1px solid var(--rule);
  }
  li:first-child {
    padding-top: 0;
    border-top: 0;
  }
  li:last-child {
    padding-bottom: 0;
  }
  .name {
    display: grid;
  }
  .name a {
    color: inherit;
    text-decoration: none;
  }
  .name a:hover {
    color: var(--accent);
  }
  .name .small {
    white-space: nowrap;
  }
  details .name .small {
    white-space: normal;
  }
  summary {
    min-height: var(--touch);
    align-content: center;
    color: var(--accent);
    font-weight: 500;
    cursor: pointer;
  }
  .hint {
    text-align: right;
  }
  .load {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: 1.35rem;
    white-space: nowrap;
  }
</style>
