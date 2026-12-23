<script lang="ts">
  // las series de un ejercicio en un entreno, tal como se registraron: las efectivas, numeradas; las demás, con su letra
  import type { ClassifiedSet, ExerciseType } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { decimal } from '$lib/nutrition';
  import { SET_KIND_LABELS, setText } from '$lib/sets';
  import { numberSets } from '$lib/training';

  let { sets, type }: { sets: ClassifiedSet[]; type: ExerciseType } = $props();

  const NONE = '–';
  const rows = $derived(numberSets(sets));
  const estimated = $derived(sets.some((set) => set.e1rmKg !== null));
  const rated = $derived(sets.some((set) => set.rpe !== null));
</script>

<table>
  <thead class="muted small">
    <tr>
      <th scope="col">{m.set_column()}</th>
      <th scope="col">{m.set_column_load()}</th>
      {#if rated}<th scope="col">{m.set_column_rpe()}</th>{/if}
      {#if estimated}<th scope="col">{m.set_column_e1rm()}</th>{/if}
    </tr>
  </thead>
  <tbody>
    {#each rows as { set, number, kind } (set.index)}
      <tr class:aside={number === null}>
        <th scope="row">
          {number ?? ''}
          {#if kind}<abbr class="muted small" title={SET_KIND_LABELS[kind].long()}>{SET_KIND_LABELS[kind].short()}</abbr>{/if}
        </th>
        <td class="num">{setText(set, type)}</td>
        {#if rated}<td class="num">{set.rpe === null ? NONE : decimal(set.rpe)}</td>{/if}
        {#if estimated}<td class="num">{set.e1rmKg === null ? NONE : decimal(set.e1rmKg)}</td>{/if}
      </tr>
    {/each}
  </tbody>
</table>

<style>
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th {
    font-weight: 500;
    text-align: left;
  }
  th,
  td {
    padding: var(--sp-1) var(--sp-2) var(--sp-1) 0;
  }
  tbody tr {
    border-top: 1px solid var(--rule);
  }
  tbody th {
    width: 4rem;
    color: var(--muted);
  }
  th:nth-child(n + 3),
  td:nth-child(n + 3) {
    width: 4.5rem;
    padding-right: 0;
    text-align: right;
  }
  .num {
    font-size: 1.2rem;
  }
  .aside .num {
    color: var(--muted);
  }
  abbr {
    text-decoration: none;
  }
</style>
