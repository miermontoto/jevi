<script lang="ts">
  // el feed en vivo de un run de evaluación: su estado y las tools de jevi que va llamando, por nombre (nunca sus
  // argumentos ni lo que devuelven). se sondea cada FEED_POLL_MS mientras vive y para al cerrarse; onend avisa para
  // recargar lo que el run deja (la evaluación o su pregunta)
  import { RUN_FEED_LIVE_STATUSES, type AgentRunFeed } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api } from '$lib/api';
  import { FEED_POLL_MS, feedToolText } from '$lib/agent';

  let { runId, onend }: { runId: number; onend: () => unknown } = $props();

  const STATUS_TEXT: Readonly<Record<(typeof RUN_FEED_LIVE_STATUSES)[number], () => string>> = {
    queued: m.agent_feed_queued,
    running: m.agent_feed_running,
    lost: m.agent_feed_lost,
  };

  let feed = $state<AgentRunFeed | null>(null);
  const status = $derived(feed && RUN_FEED_LIVE_STATUSES.find((live) => live === feed!.status));

  $effect(() => {
    const id = runId;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const tick = async () => {
      try {
        feed = await api.agentRunFeed(id);
      } catch (err) {
        // sin acceso o sin run: deja de sondear (el estado de la evaluación sigue el suyo)
        console.error('[feed] sondeo fallido:', err);
        return;
      }
      if (stopped) return;
      if (!feed.live) return void onend();
      timer = setTimeout(tick, FEED_POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  });
</script>

{#if feed?.live}
  <div class="feed" aria-live="polite">
    <p class="muted small">{status ? STATUS_TEXT[status]() : m.agent_feed_running()}</p>
    {#if feed.tools.length}
      <ol>
        {#each feed.tools as step (step.seq)}<li class="small">{feedToolText(step.tool)}</li>{/each}
      </ol>
    {/if}
  </div>
{/if}

<style>
  .feed {
    display: grid;
    gap: var(--sp-1);
  }
  ol {
    display: grid;
    gap: var(--sp-1);
    margin: 0;
    padding-left: var(--sp-4);
  }
  .small {
    font-size: 0.85rem;
  }
</style>
