<script lang="ts">
  // /licences: el aviso de la odbl de open food facts (§4.3), los datasets de foods.sqlite con su cita y licencia, la
  // licencia de jevi y las de sus dependencias de producción; datasets y paquetes los genera el build (virtual:licences)
  import DocPage from '@platform/ui/DocPage.svelte';
  import DocSection from '@platform/ui/DocSection.svelte';
  import { datasets, packages } from 'virtual:licences';
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { JEVI_LICENCE_URL, LEGAL_UPDATED, ODBL_URL, OFF_SITE_URL } from '$lib/constants';

  const toc = [
    { id: 'open-food-facts', title: m.legal_licences_off_title() },
    { id: 'generic-foods', title: m.legal_licences_foods_title() },
    { id: 'jevi', title: m.legal_licences_jevi_title() },
    { id: 'packages', title: m.legal_licences_packages_title() },
  ];
</script>

<DocPage title={m.legal_licences_title()} kicker={m.legal_kicker()} updated={LEGAL_UPDATED} lang={getLocale()} {toc}>
  {#snippet intro()}<p>{m.legal_licences_intro()}</p>{/snippet}
  <DocSection id="open-food-facts" title={m.legal_licences_off_title()}>
    <p><strong>{m.legal_licences_off_notice()}</strong></p>
    <p>{m.legal_licences_off_p1()}</p>
    <p class="links"><a href={OFF_SITE_URL} rel="external">{m.source_off()}</a> <a href={ODBL_URL} rel="external">{m.legal_licences_odbl()}</a></p>
  </DocSection>
  <DocSection id="generic-foods" title={m.legal_licences_foods_title()}>
    <p>{m.legal_licences_foods_p1()}</p>
    {#each datasets as dataset (dataset.id)}
      <div class="dataset">
        <h3>{dataset.name}</h3>
        <p>{m.legal_licences_publisher({ publisher: dataset.publisher })}</p>
        <p class="citation">{dataset.citation}</p>
        <p class="links"><a href={dataset.homepage} rel="external">{m.legal_licences_dataset_site()}</a> <a href={dataset.licenceUrl} rel="external">{m.legal_licences_dataset_licence()}</a></p>
      </div>
    {/each}
  </DocSection>
  <DocSection id="jevi" title={m.legal_licences_jevi_title()}>
    <p>{m.legal_licences_jevi_p1()} <a href={JEVI_LICENCE_URL} rel="external">{m.legal_licences_jevi_licence()}</a></p>
  </DocSection>
  <DocSection id="packages" title={m.legal_licences_packages_title()}>
    <p>{m.legal_licences_packages_p1({ count: packages.length })}</p>
    <details>
      <summary>{m.legal_licences_packages_show()}</summary>
      <table>
        <thead><tr><th>{m.legal_licences_package()}</th><th>{m.legal_licences_version()}</th><th>{m.legal_licences_licence()}</th></tr></thead>
        <tbody>
          {#each packages as pkg (`${pkg.name}@${pkg.license}`)}
            <tr><td>{pkg.name}</td><td>{pkg.versions.join(', ')}</td><td>{pkg.license}</td></tr>
          {/each}
        </tbody>
      </table>
    </details>
  </DocSection>
</DocPage>

<style>
  .dataset {
    display: grid;
    gap: var(--sp-1);
  }
  h3 {
    font-size: 1rem;
  }
  .citation {
    font-size: 0.9rem;
    overflow-wrap: anywhere;
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-4);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.85rem;
  }
  th,
  td {
    padding: var(--sp-1) var(--sp-2);
    border-bottom: 1px solid var(--rule);
    text-align: start;
    overflow-wrap: anywhere;
  }
</style>
