<script lang="ts">
  import { enhance } from '$app/forms';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import SettingRow from '#lib/components/SettingRow.svelte';
  import Switch from '#lib/components/Switch.svelte';
  import { page } from '$app/state';
  import { showToast } from '#lib/toast.svelte.ts';
  import { formatInstant } from '#lib/localDate.ts';
  let { data, form } = $props();
  // Private disables the section switches but keeps them checked (and posts them via hidden inputs), so Public restores them.
  const VIS_SECTIONS = [['coffees', 'Coffees and backlog'], ['stats', 'Stats'], ['recaps', 'Recaps'], ['recipes', 'Recipes'], ['water', 'Water'], ['gear', 'Gear'], ['pick', 'Pick for me']] as const;
  let isPublic = $state(data.visibility === 'public');
  let checked = $state<Record<string, boolean>>(Object.fromEntries(VIS_SECTIONS.map(([k]) => [k, data.publicSections.includes(k)])));
  const visDirty = $derived(isPublic !== (data.visibility === 'public') || VIS_SECTIONS.some(([k]) => checked[k] !== data.publicSections.includes(k)));
  let costs = $state({ ...data.costs });
  const costsDirty = $derived(costs.all !== data.costs.all || costs.backlog !== data.costs.backlog || costs.stats !== data.costs.stats);
  const HELP_LENGTHS = [['1h', '1 hour'], ['24h', '24 hours'], ['7d', '7 days'], ['always', 'Always']] as const;
  const helpOn0 = $derived(data.help.until !== null);
  const length0 = $derived(data.help.always ? 'always' : '24h');
  let helpOn = $state(data.help.until !== null);
  let helpLength = $state<string>(data.help.always ? 'always' : '24h');
  const helpDirty = $derived(helpOn !== helpOn0 || (helpOn && helpLength !== length0));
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

<form method="POST" action="?/visibility" use:enhance={save('Privacy saved.')}>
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
  <div class="form-actions"><button class="button button-solid button-success" type="submit" disabled={!visDirty}>Save</button></div>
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
        {#each HELP_LENGTHS as [v, l] (v)}<option value={v}>{l}</option>{/each}
      </select>
    </SettingRow>
  </SettingCard>
  <p class="text-muted">The site owner can always help, and you'll see a note here when they do.</p>
  {#if form && 'helpError' in form && form.helpError}<p class="badge badge-urgent" role="alert">{form.helpError}</p>{/if}
  <div class="form-actions"><button class="button button-solid button-success" type="submit" disabled={!helpDirty}>Save</button></div>
</form>

<style>
  .form-actions { margin-bottom: var(--space-4); }
</style>
