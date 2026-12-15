<script lang="ts">
  // páginas legales: fija lo común del armazón de @platform/ui (DocPage). sin chrome ni sesión (PUBLIC_PATHS)
  import { afterNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import { setDocShell } from '@platform/ui/doc-shell';
  import { m } from '$lib/paraglide/messages';
  import { getLocale } from '$lib/i18n';
  import { CONTACT_EMAIL } from '$lib/constants';
  import { LEGAL_NOTICE_PATH, LICENCES_PATH, PRIVACY_PATH, TERMS_PATH } from '$lib/paths';

  let { children } = $props();

  setDocShell({
    appName: m.app_name(),
    contactEmail: CONTACT_EMAIL,
    lang: getLocale(),
    afterNavigate,
    links: [
      { href: TERMS_PATH, label: m.legal_terms_link() },
      { href: PRIVACY_PATH, label: m.legal_privacy_link() },
      { href: LEGAL_NOTICE_PATH, label: m.legal_notice_link() },
      { href: LICENCES_PATH, label: m.legal_licences_link() },
    ],
    get path() {
      return page.url.pathname;
    },
  });
</script>

{@render children()}
