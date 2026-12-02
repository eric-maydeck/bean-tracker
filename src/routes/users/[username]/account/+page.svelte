<script lang="ts">
  import { page } from '$app/state';
  const home = $derived(page.data.home);
  // Temporary overview: a plain list of the subpages (the tiles replace it).
  const PAGES = [['profile', 'Profile'], ['privacy', 'Privacy'], ['security', 'Sign-in and security'], ['time', 'Time and dates'], ['brewing', 'Brewing'], ['bean-conqueror', 'Bean Conqueror']] as const;
</script>

<svelte:head>
  <title>Bean Tracker - Account</title>
</svelte:head>

<h1>Account</h1>
<ul>
  {#each PAGES as [path, label] (path)}<li><a href="{home}/account/{path}">{label}</a></li>{/each}
</ul>
