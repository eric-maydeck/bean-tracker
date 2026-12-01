<script lang="ts">
  import { page } from '$app/state';
</script>

<svelte:head><title>{page.status === 403 ? 'Private' : 'Error'}</title></svelte:head>

<h1>{page.status === 403 ? 'This section is private' : page.error?.message}</h1>
