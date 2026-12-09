<script lang="ts">
  import { page } from '$app/state';
  import { m } from '$lib/paraglide/messages';
  import { HTTP_NOT_FOUND } from '$lib/constants';
  import { HOME_PATH } from '$lib/paths';
</script>

<h1>{page.status}</h1>
<p>{page.status === HTTP_NOT_FOUND ? m.error_not_found() : m.error_generic()}</p>
<a href={HOME_PATH}>{m.error_home()}</a>
