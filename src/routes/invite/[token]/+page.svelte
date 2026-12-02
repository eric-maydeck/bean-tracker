<script lang="ts">
  import { page } from '$app/state';
  import AlreadySignedUp from '#lib/components/AlreadySignedUp.svelte';
  import SetupSteps from '#lib/components/SetupSteps.svelte';
  let { data } = $props();
  const token = $derived(page.params.token);
</script>

<svelte:head>
  <title>Bean Tracker - Invitation</title>
</svelte:head>

{#if 'alreadySignedUp' in data}
  <AlreadySignedUp username={String(data.alreadySignedUp)} />
{:else}
<h1>You're invited to Bean Tracker</h1>
<SetupSteps current={1} />

<div class="wizard">
{#if !data.live}
  <p class="notice" role="status">This link has expired or been used. Ask the person who invited you for a new one.</p>
  <p><a href="/">Back to the home page</a></p>
{:else}
  {#if data.discord}
    <p><a class="button big" href="/login/discord?intent=invite:{token}" data-sveltekit-reload>Continue with Discord</a></p>
  {/if}
  {#if data.discord}
    <p class="alt"><a href="/signup?invite={token}">Use a username and password instead</a></p>
  {:else}
    <p><a class="button" href="/signup?invite={token}">Create your account</a></p>
  {/if}
{/if}
</div>
{/if}

<style>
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
