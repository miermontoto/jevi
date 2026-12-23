<script lang="ts">
  // marca con la etiqueta beta: arriba en móvil, en el raíl en escritorio
  import { m } from '$lib/paraglide/messages';
</script>

<div class="brand"><strong>{m.app_name()}</strong> <span class="badge">{m.app_beta()}</span></div>

<style>
  .brand {
    display: flex;
    gap: var(--sp-2);
    align-items: center;
  }
  strong {
    font-family: var(--font-num);
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1;
  }
</style>
