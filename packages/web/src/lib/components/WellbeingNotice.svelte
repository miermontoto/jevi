<script lang="ts">
  // aviso de bienestar junto al objetivo y los objetivos de la semana: siempre visible, sin alarma ni afirmaciones
  // médicas, con un recurso de apoyo según el idioma. con LOW_INTAKE_DAYS días completos bajo el suelo de energía
  // cambia a una variante amable (nunca felicita comer menos)
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { WELLBEING_URL } from '$lib/constants';

  let { lowIntake = false }: { lowIntake?: boolean } = $props();
</script>

<aside class="card" aria-labelledby="wellbeing-title">
  <h2 id="wellbeing-title">{m.wellbeing_title()}</h2>
  <p>{lowIntake ? m.wellbeing_low_intake() : m.wellbeing_body()}</p>
  <a href={WELLBEING_URL[getLocale()]} rel="external noopener" target="_blank">{m.wellbeing_link()}</a>
</aside>
