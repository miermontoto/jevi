<script lang="ts">
  // una sección legal: sus párrafos, con el correo de contacto como enlace donde aparece
  import DocSection from '@platform/ui/DocSection.svelte';
  import { CONTACT_EMAIL } from '$lib/constants';

  let { id, title, paragraphs }: { id: string; title: string; paragraphs: string[] } = $props();
</script>

<DocSection {id} {title}>
  {#each paragraphs as paragraph, i (i)}
    <p>{#each paragraph.split(CONTACT_EMAIL) as part, j (j)}{#if j > 0}<a href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a>{/if}{part}{/each}</p>
  {/each}
</DocSection>
