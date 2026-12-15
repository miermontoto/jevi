<script lang="ts">
  // consentimiento de las funciones de ia (opcional, aparte del de salud): sin él ningún agente recibe nada. retirarlo
  // cancela las tareas en curso (y sus tokens) y borra las estimaciones pendientes y las respuestas de los agentes
  import { AI_PROCESSING_CONSENT } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import ConsentCard from './ConsentCard.svelte';

  let { given = false, readonly }: { given?: boolean; readonly: boolean } = $props();

  // el texto que se consiente lo sirve la api (CONSENT_TEXT_KEYS en api/src/messages.ts) y ella calcula su sha256
  const text = {
    title: m.ai_consent_title(),
    given: m.ai_consent_given(),
    button: m.ai_consent_button(),
    withdraw: m.ai_consent_withdraw(),
    withdrawConfirm: m.ai_consent_withdraw_confirm(),
  };
</script>

<ConsentCard kind={AI_PROCESSING_CONSENT} {text} {given} {readonly} />
