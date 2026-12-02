<script lang="ts">
  import { enhance } from '$app/forms';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import SettingRow from '#lib/components/SettingRow.svelte';
  import Switch from '#lib/components/Switch.svelte';
  import { showToast } from '#lib/toast.svelte.ts';
  let { data, form } = $props();
  // Private disables the section switches but keeps them checked (and posts them via hidden inputs), so Public restores them.
  const VIS_SECTIONS = [['coffees', 'Coffees and backlog'], ['stats', 'Stats'], ['recaps', 'Recaps'], ['recipes', 'Recipes'], ['water', 'Water'], ['gear', 'Gear'], ['pick', 'Pick for me']] as const;
  let isPublic = $state(data.visibility === 'public');
  let checked = $state<Record<string, boolean>>(Object.fromEntries(VIS_SECTIONS.map(([k]) => [k, data.publicSections.includes(k)])));
  const save: import('$app/forms').SubmitFunction = () => async ({ result, update }) => {
    await update({ navigate: false, reset: false });
    if (result.type === 'success') showToast('Privacy saved.');
  };
</script>

<svelte:head>
  <title>Bean Tracker - Privacy</title>
</svelte:head>

<h1>Privacy</h1>
<p class="lead">Who can open your page. Signed in as you, you always see everything.</p>

<form method="POST" action="?/visibility" use:enhance={save}>
  <input type="hidden" name="visibility" value={isPublic ? 'public' : 'private'} />
  <SettingCard title="Visitors" id="visibility">
    <SettingRow label="Public page" help="Visitors can open the sections switched on below. Off hides all of them.">
      <Switch name="public" bind:checked={isPublic} label="Public page" />
    </SettingRow>
    {#each VIS_SECTIONS as [key, label] (key)}
      <SettingRow {label} child disabled={!isPublic}>
        <Switch name="section-{key}" bind:checked={checked[key]} disabled={!isPublic} {label} />
      </SettingRow>
      {#if checked[key]}<input type="hidden" name="section" value={key} />{/if}
    {/each}
  </SettingCard>
  <p class="text-muted">Coffee names from hidden sections still show elsewhere, without links.</p>
  {#if form && 'visError' in form && form.visError}<p class="badge badge-urgent" role="alert">{form.visError}</p>{/if}
  <div class="form-actions"><button class="button button-solid button-success" type="submit">Save</button></div>
</form>
