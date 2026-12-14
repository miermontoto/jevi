<script lang="ts">
  // semana de las pantallas de métricas: anterior, la mostrada y siguiente (nunca más allá de la actual)
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { currentWeek, shiftWeek, WEEK_PARAM } from '$lib/metrics';

  let { week }: { week: string } = $props();

  const DATE_FORMAT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', timeZone: 'UTC' };
  const dateFormat = new Intl.DateTimeFormat(getLocale(), DATE_FORMAT);
  const href = (weeks: number) => `?${WEEK_PARAM}=${shiftWeek(week, weeks)}`;
</script>

<nav>
  <a href={href(-1)} aria-label={m.metrics_prev_week()}>‹</a>
  <strong>{m.metrics_week_of({ date: dateFormat.format(Date.parse(`${week}T00:00:00Z`)) })}</strong>
  {#if week < currentWeek()}<a href={href(1)} aria-label={m.metrics_next_week()}>›</a>{:else}<span></span>{/if}
</nav>

<style>
  nav {
    display: grid;
    grid-template-columns: 2.5em 1fr 2.5em;
    align-items: center;
    text-align: center;
  }
  a {
    padding: var(--sp-1) var(--sp-2);
    font-size: 1.4rem;
    text-decoration: none;
  }
</style>
