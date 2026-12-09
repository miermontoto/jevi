<script lang="ts">
  // aviso fijo de los textos legales mientras sean borradores (quitar al cerrar las versiones definitivas)
  import { m } from '$lib/paraglide/messages';
</script>

<p class="draft" role="note">{m.legal_draft_notice()}</p>

<style>
  .draft {
    position: sticky;
    top: 0;
    z-index: 1;
    margin: 0;
    padding: var(--sp-2) var(--sp-4);
    padding-top: max(var(--sp-2), var(--safe-top));
    background: var(--warn-bg);
    color: var(--warn-ink);
    font-weight: 600;
    text-align: center;
  }
</style>
