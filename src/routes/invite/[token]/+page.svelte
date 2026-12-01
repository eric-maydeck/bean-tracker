<script lang="ts">
  import { page } from '$app/state';
  let { data } = $props();
  const token = $derived(page.params.token);
</script>

<svelte:head>
  <title>Bean Tracker - Invitation</title>
</svelte:head>

<h1>You're invited</h1>

{#if !data.live}
  <p class="badge badge-urgent">This link has expired or been used</p>
{:else}
  {#if data.discord}
    <p><a class="button" href="/login/discord?intent=invite:{token}" data-sveltekit-reload>Continue with Discord</a></p>
  {/if}
  <p><a href="/signup?invite={token}">Use a username and password instead</a></p>
{/if}
