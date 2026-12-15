<script lang="ts">
  // /privacy: BORRADOR de la política de privacidad de jevi sobre el armazón DocPage (no la de @platform/ui, que describe
  // otra app: cuenta propia, sin salud ni proveedores de IA)
  import DocPage from '@platform/ui/DocPage.svelte';
  import DraftNotice from '$lib/components/DraftNotice.svelte';
  import LegalSection from '$lib/components/LegalSection.svelte';
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { CONTACT_EMAIL, LEGAL_UPDATED } from '$lib/constants';

  const email = { email: CONTACT_EMAIL };
  const SECTIONS = [
    { id: 'controller', title: m.legal_privacy_controller_title, paragraphs: [() => m.legal_privacy_controller_p1(email)] },
    { id: 'purposes', title: m.legal_privacy_purposes_title, paragraphs: [() => m.legal_privacy_purposes_p1()] },
    { id: 'data', title: m.legal_privacy_data_title, paragraphs: [() => m.legal_privacy_data_p1(), () => m.legal_privacy_data_p2()] },
    { id: 'health-data', title: m.legal_privacy_health_title, paragraphs: [() => m.legal_privacy_health_p1(), () => m.legal_privacy_health_p2()] },
    { id: 'hevy', title: m.legal_privacy_hevy_title, paragraphs: [() => m.legal_privacy_hevy_p1(), () => m.legal_privacy_hevy_p2()] },
    { id: 'food-data', title: m.legal_privacy_food_title, paragraphs: [() => m.legal_privacy_food_p1(), () => m.legal_privacy_food_p2()] },
    { id: 'ai', title: m.legal_privacy_ai_title, paragraphs: [() => m.legal_privacy_ai_p1(), () => m.legal_privacy_ai_p2(), () => m.legal_privacy_ai_p3(), () => m.legal_privacy_ai_p4(), () => m.legal_privacy_ai_p5()] },
    { id: 'photos', title: m.legal_privacy_photos_title, paragraphs: [() => m.legal_privacy_photos_p1()] },
    { id: 'processors', title: m.legal_privacy_processors_title, paragraphs: [() => m.legal_privacy_processors_p1()] },
    { id: 'transfers', title: m.legal_privacy_transfers_title, paragraphs: [() => m.legal_privacy_transfers_p1()] },
    { id: 'wellness', title: m.legal_privacy_wellness_title, paragraphs: [() => m.legal_privacy_wellness_p1()] },
    { id: 'retention', title: m.legal_privacy_retention_title, paragraphs: [() => m.legal_privacy_retention_p1(), () => m.legal_privacy_retention_p2(), () => m.legal_privacy_retention_p3()] },
    { id: 'rights', title: m.legal_privacy_rights_title, paragraphs: [() => m.legal_privacy_rights_p1(email), () => m.legal_privacy_rights_p2()] },
    { id: 'minors', title: m.legal_privacy_minors_title, paragraphs: [() => m.legal_privacy_minors_p1()] },
    { id: 'automated', title: m.legal_privacy_automated_title, paragraphs: [() => m.legal_privacy_automated_p1()] },
    { id: 'security', title: m.legal_privacy_security_title, paragraphs: [() => m.legal_privacy_security_p1()] },
    { id: 'cookies', title: m.legal_privacy_cookies_title, paragraphs: [() => m.legal_privacy_cookies_p1()] },
    { id: 'diagnostics', title: m.legal_privacy_diagnostics_title, paragraphs: [() => m.legal_privacy_diagnostics_p1()] },
    { id: 'changes', title: m.legal_privacy_changes_title, paragraphs: [() => m.legal_privacy_changes_p1()] },
  ];
  const toc = SECTIONS.map(({ id, title }) => ({ id, title: title() }));
</script>

<DraftNotice />
<DocPage title={m.legal_privacy_title()} kicker={m.legal_kicker()} updated={LEGAL_UPDATED} lang={getLocale()} {toc}>
  {#snippet intro()}<p>{m.legal_privacy_intro()}</p>{/snippet}
  {#each SECTIONS as section (section.id)}
    <LegalSection id={section.id} title={section.title()} paragraphs={section.paragraphs.map((paragraph) => paragraph())} />
  {/each}
</DocPage>
