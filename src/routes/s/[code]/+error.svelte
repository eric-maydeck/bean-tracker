<script lang="ts">
  import { page } from '$app/state';
  const home = $derived(page.data.home);
</script>

<h1>{page.status === 404 ? 'This link has expired' : 'Something went wrong'}</h1>
<p>Short links stop working after a year without use.</p>
<p><a href={home ? `${home}/coffees` : '/'}>Go to Coffees</a></p>
