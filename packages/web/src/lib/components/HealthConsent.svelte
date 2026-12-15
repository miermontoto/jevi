<script lang="ts">
  // consentimiento de datos de salud (rgpd art. 9): se da en ajustes de hevy, y en hoy y comida mientras falta; se
  // retira en ajustes, lo que desconecta hevy y purga lo derivado y lo registrado de comida y peso
  import { HEALTH_DATA_CONSENT } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import ConsentCard from './ConsentCard.svelte';

  let { given = false, readonly }: { given?: boolean; readonly: boolean } = $props();

  // el texto que se consiente lo sirve la api (CONSENT_TEXT_KEYS en api/src/messages.ts) y ella calcula su sha256
  const text = {
    title: m.hevy_consent_title(),
    given: m.hevy_consent_given(),
    button: m.hevy_consent_button(),
    withdraw: m.hevy_consent_withdraw(),
    withdrawConfirm: m.hevy_consent_withdraw_confirm(),
  };
</script>

<ConsentCard kind={HEALTH_DATA_CONSENT} {text} {given} {readonly} />
