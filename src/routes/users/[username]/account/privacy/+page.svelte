<script lang="ts">
  import { enhance } from '$app/forms';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import SettingRow from '#lib/components/SettingRow.svelte';
  import VisibilityControls from '#lib/components/VisibilityControls.svelte';
  import Switch from '#lib/components/Switch.svelte';
  import { page } from '$app/state';
  import { showToast } from '#lib/toast.svelte.ts';
  import { formatInstant } from '#lib/localDate.ts';
  let { data, form } = $props();
  // The wizard's visibility chips: Private keeps the ticked sections (posted as hidden fields), so Public restores them.
  let visibility = $state<'public' | 'private'>(data.visibility === 'public' ? 'public' : 'private');
  let sections = $state([...data.publicSections]);
  const visValid = $derived(visibility === 'private' || sections.length > 0);
  const visDirty = $derived(visibility !== data.visibility || sections.length !== data.publicSections.length || sections.some((k) => !data.publicSections.includes(k)));
  let costs = $state({ ...data.costs });
  const costsDirty = $derived(costs.all !== data.costs.all || costs.backlog !== data.costs.backlog || costs.stats !== data.costs.stats);
  const HELP_OPTIONS = [['1h', '1 hour'], ['24h', '24 hours'], ['7d', '7 days'], ['always', 'Always']] as const;
  const helpOn0 = $derived(data.help.until !== null);
  let helpOn = $state(data.help.until !== null);
  let helpLength = $state<string>(data.help.length);
  // While on, saving restarts the window from now, so Save stays enabled; off, only turning it off is a change.
  const helpDirty = $derived(helpOn || helpOn0);
  const helpNote = $derived(
    data.help.until === null ? '' : data.help.always ? 'On, no end date'
      : `On until ${formatInstant(new Date(data.help.until).toISOString(), page.data.displayZone?.zone, page.data.dateFormat, false)}`
  );
  const save = (msg: string): import('$app/forms').SubmitFunction => () => async ({ result, update }) => {
    await update({ navigate: false, reset: false });
    if (result.type === 'success') showToast(msg);
  };
</script>

<svelte:head>
  <title>Bean Tracker - Privacy</title>
</svelte:head>

<h1>Privacy</h1>
<p class="lead">Who can open your page. Signed in as you, you always see everything.</p>

{#if page.data.viewingAs}
<p class="viewas-note">Not available while viewing as someone.</p>
{:else}
<form method="POST" action="?/visibility" use:enhance={save('Privacy saved.')}>
  <VisibilityControls bind:visibility bind:sections />
  {#if form && 'visError' in form && form.visError}<p class="badge badge-urgent" role="alert">{form.visError}</p>{/if}
  <div class="form-actions"><button class="button button-solid button-success" type="submit" disabled={!visDirty || !visValid}>Save</button></div>
</form>

<form method="POST" action="?/costs" use:enhance={save('Costs saved.')}>
  <SettingCard title="Costs" id="costs">
    <SettingRow label="Hide cost data" help="Hidden for everyone viewing, you included.">
      <Switch name="sw-all" bind:checked={costs.all} label="Hide cost data" />
    </SettingRow>
    <SettingRow label="Hide costs in backlog and subscriptions" child disabled={!costs.all}>
      <Switch name="sw-backlog" bind:checked={costs.backlog} disabled={!costs.all} label="Hide costs in backlog and subscriptions" />
    </SettingRow>
    <SettingRow label="Hide costs in stats" help="Includes Recaps and gear costs." child disabled={!costs.all}>
      <Switch name="sw-stats" bind:checked={costs.stats} disabled={!costs.all} label="Hide costs in stats" />
    </SettingRow>
    {#each ['all', 'backlog', 'stats'] as const as k (k)}{#if costs[k]}<input type="hidden" name={k} value="on" />{/if}{/each}
  </SettingCard>
  <div class="form-actions"><button class="button button-solid button-success" type="submit" disabled={!costsDirty}>Save</button></div>
</form>

<form method="POST" action="?/help" use:enhance={save('Help saved.')}>
  <SettingCard title="Help" id="help">
    <SettingRow label="Let an admin help" help={helpNote || 'Admins can open your account to help while this is on.'}>
      <Switch name="help" bind:checked={helpOn} label="Let an admin help" />
      <select class="ctl-select" name="length" bind:value={helpLength} disabled={!helpOn} aria-label="For how long">
        {#each HELP_OPTIONS as [v, l] (v)}<option value={v}>{l}</option>{/each}
      </select>
    </SettingRow>
  </SettingCard>
  <p class="text-muted">The site owner can always help, and you'll see a note here when they do.</p>
  {#if form && 'helpError' in form && form.helpError}<p class="badge badge-urgent" role="alert">{form.helpError}</p>{/if}
  <div class="form-actions"><button class="button button-solid button-success" type="submit" disabled={!helpDirty}>Save</button></div>
</form>
{/if}

<style>
  .form-actions { margin-bottom: var(--space-4); }
</style>
