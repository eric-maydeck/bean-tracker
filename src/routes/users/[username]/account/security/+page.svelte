<script lang="ts">
  import SecurityBlock from '../SecurityBlock.svelte';
  let { data, form } = $props();
</script>

<svelte:head>
  <title>Bean Tracker - Sign-in and security</title>
</svelte:head>

<h1>Sign-in and security</h1>
<p class="lead">How you sign in, and where you are signed in.</p>

{#if data.security}<SecurityBlock security={data.security} {form} />{/if}
