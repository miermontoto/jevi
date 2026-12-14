<script lang="ts">
  // consentimiento de datos de salud (rgpd art. 9): se da en ajustes de hevy, y en hoy y comida mientras falta; se
  // retira en ajustes, lo que desconecta hevy y purga lo derivado y lo registrado de comida y peso
  import { HEALTH_DATA_CONSENT } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import ConsentCard from './ConsentCard.svelte';

  let { given = false, readonly }: { given?: boolean; readonly: boolean } = $props();

  // lo que se consiente es exactamente lo que se muestra; su sha256 queda en el registro de consentimientos
  const paragraphs = [m.legal_privacy_health_p1(), m.legal_privacy_health_p2(), m.hevy_consent_statement()];
  const text = {
    title: m.hevy_consent_title(),
    given: m.hevy_consent_given(),
    button: m.hevy_consent_button(),
    withdraw: m.hevy_consent_withdraw(),
    withdrawConfirm: m.hevy_consent_withdraw_confirm(),
  };
</script>

<ConsentCard kind={HEALTH_DATA_CONSENT} {paragraphs} {text} {given} {readonly} />
