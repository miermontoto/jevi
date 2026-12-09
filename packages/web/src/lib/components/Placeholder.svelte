<script lang="ts">
  // pestaña aún sin contenido: título y qué traerá
  import { m } from '$lib/paraglide/messages';

  let { title, body }: { title: string; body: string } = $props();
</script>

<svelte:head><title>{title} · {m.app_name()}</title></svelte:head>

<h1>{title}</h1>
<p class="muted">{body}</p>
