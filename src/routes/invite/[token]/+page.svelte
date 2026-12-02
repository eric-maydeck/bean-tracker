<script lang="ts">
  import { page } from '$app/state';
  import SetupSteps from '#lib/components/SetupSteps.svelte';
  let { data } = $props();
  const token = $derived(page.params.token);
</script>

<svelte:head>
  <title>Bean Tracker - Invitation</title>
</svelte:head>

<SetupSteps current={1} />
<h1>You're invited to Bean Tracker</h1>

{#if !data.live}
  <p class="closed">This link has expired or been used. Ask the person who invited you for a new one.</p>
  <p><a href="/">Back to the home page</a></p>
{:else}
  {#if data.discord}
    <p><a class="button big" href="/login/discord?intent=invite:{token}" data-sveltekit-reload>Continue with Discord</a></p>
  {/if}
  <p class="alt"><a href="/signup?invite={token}">Use a username and password instead</a></p>
{/if}

<style>
  .closed {
    max-width: 30rem;
  }
  .big {
    display: inline-flex;
    align-items: center;
    min-height: 52px;
    font-size: 1.1rem;
  }
  .alt {
    font-size: 0.85rem;
  }
</style>
