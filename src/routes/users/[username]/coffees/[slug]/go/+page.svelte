<script lang="ts">
  let { data } = $props();
</script>

<svelte:head>
  <title>Bean Tracker - Leaving for {data.host}</title>
</svelte:head>

<h1>You're leaving Bean Tracker</h1>

<p>This link from {data.roaster} · {data.coffee} goes to <strong>{data.host}</strong>, a site Bean Tracker doesn't check.</p>
<p class="url">{data.href}</p>
<a class="button" href={data.href} rel="noopener noreferrer nofollow">Continue to {data.host}</a>

<style>
  .url {
    overflow-wrap: anywhere;
    color: var(--color-text-muted);
  }
  .button {
    display: flex;
    width: fit-content;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
</style>
