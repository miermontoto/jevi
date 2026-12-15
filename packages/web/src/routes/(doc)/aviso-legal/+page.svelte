<script lang="ts">
  // /aviso-legal: BORRADOR. el titular y su contacto; jevi es un proyecto personal sin actividad económica, fuera de la
  // lssi, así que no publica nif ni domicilio (si un día cobra, anuncia o acepta donaciones, el art. 10 sí los pide)
  import DocPage from '@platform/ui/DocPage.svelte';
  import DraftNotice from '$lib/components/DraftNotice.svelte';
  import LegalSection from '$lib/components/LegalSection.svelte';
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { CONTACT_EMAIL, LEGAL_UPDATED } from '$lib/constants';

  const SECTIONS = [
    { id: 'owner', title: m.legal_notice_owner_title, paragraphs: [() => m.legal_notice_owner_p1({ email: CONTACT_EMAIL })] },
    { id: 'activity', title: m.legal_notice_activity_title, paragraphs: [() => m.legal_notice_activity_p1()] },
    { id: 'hosting', title: m.legal_notice_hosting_title, paragraphs: [() => m.legal_notice_hosting_p1()] },
    { id: 'intellectual-property', title: m.legal_notice_ip_title, paragraphs: [() => m.legal_notice_ip_p1()] },
    { id: 'content-links', title: m.legal_notice_liability_title, paragraphs: [() => m.legal_notice_liability_p1()] },
  ];
  const toc = SECTIONS.map(({ id, title }) => ({ id, title: title() }));
</script>

<DraftNotice />
<DocPage title={m.legal_notice_title()} kicker={m.legal_kicker()} updated={LEGAL_UPDATED} lang={getLocale()} {toc}>
  {#snippet intro()}<p>{m.legal_notice_intro()}</p>{/snippet}
  {#each SECTIONS as section (section.id)}
    <LegalSection id={section.id} title={section.title()} paragraphs={section.paragraphs.map((paragraph) => paragraph())} />
  {/each}
</DocPage>
