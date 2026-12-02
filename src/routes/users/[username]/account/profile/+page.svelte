<script lang="ts">
  import { enhance } from '$app/forms';
  import { page } from '$app/state';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import SettingRow from '#lib/components/SettingRow.svelte';
  import { showToast } from '#lib/toast.svelte.ts';
  let { form } = $props();
  const home = $derived(page.data.home);
  let newName = $state(page.params.username ?? '');
  const saveRename: import('$app/forms').SubmitFunction = () => async ({ result, update }) => {
    await update();
    if (result.type === 'success' || result.type === 'redirect') showToast('Username changed. Sign in with your new name from now on.');
  };
</script>

<svelte:head>
  <title>Bean Tracker - Profile</title>
</svelte:head>

<h1>Profile</h1>
<p class="lead">How your page is named and found.</p>

<SettingCard title="Username" id="username">
  <form method="POST" action="?/rename" use:enhance={saveRename}>
    <SettingRow label="Username" help="Your page lives at /users/{page.params.username}. Links to old names keep working, and nobody else can take them. Bean Conqueror uploads keep working; update the username there when you can." for="rename-username">
      <input id="rename-username" name="username" bind:value={newName} autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="30" required />
      <button class="button button-solid button-success" type="submit" disabled={newName.trim().toLowerCase() === page.params.username}>Save</button>
    </SettingRow>
    {#if form && 'renameError' in form && form.renameError}<p class="badge badge-urgent err" role="alert">{form.renameError}</p>{/if}
  </form>
</SettingCard>

<SettingCard title="Public page" id="public-page">
  <SettingRow label="Your public page" help="What visitors see, as set under Privacy.">
    <a class="button button-secondary" href={home}>Open</a>
  </SettingRow>
</SettingCard>

<style>
  p.err { margin: 0 var(--space-4) var(--space-3); }
  .button { margin: 0; min-height: 44px; display: inline-flex; align-items: center; }
  input { min-width: 0; width: 100%; }
</style>
