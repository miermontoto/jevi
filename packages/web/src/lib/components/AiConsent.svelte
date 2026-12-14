<script lang="ts">
  // consentimiento de las funciones de ia (opcional, aparte del de salud): sin él ningún agente recibe nada. retirarlo
  // cancela las tareas en curso (y sus tokens) y borra las estimaciones pendientes y las respuestas de los agentes
  import { AI_PROCESSING_CONSENT } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import ConsentCard from './ConsentCard.svelte';

  let { given = false, readonly }: { given?: boolean; readonly: boolean } = $props();

  // lo que se consiente es exactamente lo que se muestra: la sección de ia de la política y la declaración
  const paragraphs = [m.legal_privacy_ai_p1(), m.legal_privacy_ai_p2(), m.legal_privacy_ai_p3(), m.legal_privacy_ai_p4(), m.ai_consent_statement()];
  const text = {
    title: m.ai_consent_title(),
    given: m.ai_consent_given(),
    button: m.ai_consent_button(),
    withdraw: m.ai_consent_withdraw(),
    withdrawConfirm: m.ai_consent_withdraw_confirm(),
  };
</script>

<ConsentCard kind={AI_PROCESSING_CONSENT} {paragraphs} {text} {given} {readonly} />
