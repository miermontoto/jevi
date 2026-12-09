<script lang="ts">
  // /privacy: BORRADOR. la política compartida de @platform/ui (cuenta, sesiones, diagnóstico, derechos) más las
  // secciones propias de jevi: salud (rgpd art. 9), hevy, alimentos y off, ia en el runner propio, fotos, proveedores
  import PrivacyPolicy from '@platform/ui/PrivacyPolicy.svelte';
  import DraftNotice from '$lib/components/DraftNotice.svelte';
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { LEGAL_UPDATED, MIER_ID } from '$lib/constants';
</script>

{#snippet paragraphs(items: (() => string)[])}
  {#each items as item, i (i)}<p>{item()}</p>{/each}
{/snippet}

{#snippet health()}{@render paragraphs([m.legal_privacy_health_p1, m.legal_privacy_health_p2, m.legal_privacy_health_p3])}{/snippet}
{#snippet hevy()}{@render paragraphs([m.legal_privacy_hevy_p1, m.legal_privacy_hevy_p2])}{/snippet}
{#snippet food()}{@render paragraphs([m.legal_privacy_food_p1, m.legal_privacy_food_p2])}{/snippet}
{#snippet ai()}{@render paragraphs([m.legal_privacy_ai_p1, m.legal_privacy_ai_p2, m.legal_privacy_ai_p3, m.legal_privacy_ai_p4])}{/snippet}
{#snippet photos()}{@render paragraphs([m.legal_privacy_photos_p1])}{/snippet}
{#snippet hosting()}{@render paragraphs([m.legal_privacy_hosting_p1])}{/snippet}
{#snippet retention()}{@render paragraphs([m.legal_privacy_retention_p1, m.legal_privacy_retention_p2])}{/snippet}

<DraftNotice />
<PrivacyPolicy
  updated={LEGAL_UPDATED}
  authProvider={MIER_ID}
  lang={getLocale()}
  extra={[
    { id: 'health-data', title: m.legal_privacy_health_title(), body: health },
    { id: 'hevy', title: m.legal_privacy_hevy_title(), body: hevy },
    { id: 'food-data', title: m.legal_privacy_food_title(), body: food },
    { id: 'ai', title: m.legal_privacy_ai_title(), body: ai },
    { id: 'photos', title: m.legal_privacy_photos_title(), body: photos },
    { id: 'hosting', title: m.legal_privacy_hosting_title(), body: hosting },
    { id: 'retention-periods', title: m.legal_privacy_retention_title(), body: retention },
  ]}
/>
