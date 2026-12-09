<script lang="ts">
  // /terms: BORRADOR de las condiciones de uso sobre el armazón DocPage de @platform/ui
  import DocPage from '@platform/ui/DocPage.svelte';
  import DocSection from '@platform/ui/DocSection.svelte';
  import DraftNotice from '$lib/components/DraftNotice.svelte';
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { LEGAL_UPDATED } from '$lib/constants';

  const SECTIONS = [
    { id: 'service', title: m.legal_terms_service_title, paragraphs: [m.legal_terms_service_p1] },
    { id: 'eligibility', title: m.legal_terms_eligibility_title, paragraphs: [m.legal_terms_eligibility_p1] },
    { id: 'not-medical', title: m.legal_terms_health_title, paragraphs: [m.legal_terms_health_p1, m.legal_terms_health_p2] },
    { id: 'hevy', title: m.legal_terms_hevy_title, paragraphs: [m.legal_terms_hevy_p1] },
    { id: 'ai', title: m.legal_terms_ai_title, paragraphs: [m.legal_terms_ai_p1] },
    { id: 'acceptable-use', title: m.legal_terms_use_title, paragraphs: [m.legal_terms_use_p1] },
    { id: 'licences', title: m.legal_terms_licences_title, paragraphs: [m.legal_terms_licences_p1] },
    { id: 'availability', title: m.legal_terms_availability_title, paragraphs: [m.legal_terms_availability_p1] },
    { id: 'liability', title: m.legal_terms_liability_title, paragraphs: [m.legal_terms_liability_p1] },
    { id: 'termination', title: m.legal_terms_termination_title, paragraphs: [m.legal_terms_termination_p1] },
    { id: 'law', title: m.legal_terms_law_title, paragraphs: [m.legal_terms_law_p1] },
    { id: 'changes', title: m.legal_terms_changes_title, paragraphs: [m.legal_terms_changes_p1] },
  ];
  const toc = SECTIONS.map(({ id, title }) => ({ id, title: title() }));
</script>

<DraftNotice />
<DocPage title={m.legal_terms_title()} kicker={m.legal_kicker()} updated={LEGAL_UPDATED} lang={getLocale()} {toc}>
  {#snippet intro()}<p>{m.legal_terms_intro()}</p>{/snippet}
  {#each SECTIONS as section (section.id)}
    <DocSection id={section.id} title={section.title()}>
      {#each section.paragraphs as paragraph, i (i)}<p>{paragraph()}</p>{/each}
    </DocSection>
  {/each}
</DocPage>
