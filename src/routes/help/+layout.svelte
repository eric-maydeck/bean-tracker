<script lang="ts">
  let { children } = $props();
</script>

<svelte:head>
  <title>Bean Tracker - Help</title>
</svelte:head>

<!-- The guide's page list is the Help panel in the site menu (SiteNav). -->
<article class="help-body">{@render children()}</article>

<style>
  .help-body { max-width: 46rem; min-width: 0; }
  .help-body :global(h1) { margin-top: 0; }
  .help-body :global(h2) { margin-top: var(--space-5); }
</style>
