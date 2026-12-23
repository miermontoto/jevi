<script lang="ts">
  // récords de 1rm estimado: el nuevo, lo que mejora el anterior y su fecha; uno sin confirmar lo dice
  import type { PersonalRecord } from '@jevi/contracts';
  import { getLocale } from '$lib/i18n';
  import { m } from '$lib/paraglide/messages';
  import { PR_LABELS } from '$lib/metrics';
  import { decimal } from '$lib/nutrition';
  import { exerciseHref } from '$lib/paths';

  // named: los de varios ejercicios, cada uno con su nombre y su enlace
  let { records, named = false }: { records: PersonalRecord[]; named?: boolean } = $props();

  const DATE = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const SEPARATOR = ' · ';
  const dateOf = (pr: PersonalRecord) => DATE.format(Date.parse(`${pr.date}T00:00:00Z`));
  const detail = (pr: PersonalRecord) => [...(named ? [dateOf(pr)] : []), ...(pr.previousKg === null ? [] : [m.exercise_record_from({ kg: decimal(pr.previousKg) })])].join(SEPARATOR);
</script>

<ul>
  {#each records as pr (`${pr.templateId}-${pr.date}-${pr.e1rmKg}`)}
    <li>
      <span class="what">
        {#if named}<a href={exerciseHref(pr.templateId)}><strong>{pr.title}</strong></a>{:else}<strong>{dateOf(pr)}</strong>{/if}
        <span class="muted small">{detail(pr)}</span>
      </span>
      {#if pr.status !== 'confirmed'}<span class="badge neutral">{PR_LABELS[pr.status]()}</span>{/if}
      <span class="value"><span class="num">{m.weight_value({ kg: decimal(pr.e1rmKg) })}</span>{#if pr.jumpPct !== null}<span class="gain small">{m.training_pr_jump({ pct: decimal(pr.jumpPct) })}</span>{/if}</span>
    </li>
  {/each}
</ul>

<style>
  ul {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    padding-block: var(--sp-3);
  }
  li + li {
    border-top: 1px solid var(--rule);
  }
  li:first-child {
    padding-top: 0;
  }
  li:last-child {
    padding-bottom: 0;
  }
  a {
    color: inherit;
    text-decoration: none;
  }
  a:hover {
    color: var(--accent);
  }
  .what {
    display: grid;
    flex: 1;
    min-width: 0;
  }
  .value {
    display: grid;
    justify-items: end;
  }
  .num {
    font-size: 1.35rem;
    white-space: nowrap;
  }
  .gain {
    color: var(--accent);
  }
</style>
