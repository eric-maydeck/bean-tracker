<script lang="ts">
  import Stamp from '#lib/components/Stamp.svelte';
  import { enhance } from '$app/forms';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import BqZipPicker from '#lib/components/BqZipPicker.svelte';
  import BqImportResult from '#lib/components/BqImportResult.svelte';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import LastBatch from '#lib/components/LastBatch.svelte';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import { showToast } from '#lib/toast.svelte.ts';
  import { postAction } from '#lib/postAction.ts';
  import { page } from '$app/state';
  let { data, form } = $props();
  const home = $derived(page.data.home);
  // A water warning's Accept or Undo toasts with Undo (the opposite action on the same water).
  const waterToast = (name: string, say: string, reverse: string): import('$app/forms').SubmitFunction => ({ formData }) => {
    const id = String(formData.get('id'));
    return async ({ result, update }) => {
      await update({ navigate: false });
      if (result.type === 'success') showToast(`${say} "${name}".`, { undo: () => postAction(`?/${reverse}`, { id }) });
    };
  };
  const s = $derived(data.status);
  const review = $derived(`${home}/account/bean-conqueror/review`);
  const exportPage = $derived(`${home}/account/bean-conqueror/export`);
</script>

<svelte:head>
  <title>Bean Tracker - Bean Conqueror</title>
</svelte:head>

<h1>Bean Conqueror</h1>
<p class="lead">Bring your Bean Conqueror brews in, and match its beans to your coffees.</p>

<SettingCard title="Brew data (zip)" id="brew-data">
<div class="body">
  <p class="text-muted">Last updated: <Stamp iso={data.lastImportedAt} /></p>
  <BqZipPicker action="?/importBeanConqueror" review={data.reviewFirst} />
  {#if form && 'importError' in form && form.importError}
    <p class="badge badge-urgent"><CoffeeName text={form.importError} /></p>
  {:else if form && 'changes' in form && form.changes}
    <div class="bq-result" role="status">
      <BqImportResult changes={form.changes} auto={form.auto} kept={form.kept} aboveMax={form.aboveMax} {review} />
      <p class="bq-links">
        <a class="button button-secondary" href="{home}/stats">See your stats</a>
        {#if form.kept !== 'failed'}<a class="button button-secondary" href={exportPage}>Export to BQ</a>{/if}
      </p>
    </div>
  {/if}
  <p class="text-muted">
    In Bean Conqueror: Settings → Export, then pick Beanconqueror.zip here. Do this before or after the flow upload;
    brews and flows join up either way. How to set up filters:
    <a href="https://github.com/eric-maydeck/bean-tracker#bean-conqueror-filters" target="_blank" rel="noopener">Bean Conqueror filters</a>.
  </p>

  {#if data.warnings.length || data.waterWarnings.length}
    {@const open = data.waterWarnings.filter((w) => !w.accepted)}
    {@const accepted = data.waterWarnings.filter((w) => w.accepted)}
    <details class="warnings">
      <summary>Data warnings ({data.warnings.length + open.length})</summary>
      <p class="text-muted">Brews and waters worth fixing in BQ before re-importing. Nothing here blocks or changes an import.</p>
      <ul class="warn-list">
        {#each open as w (w.id)}
          <li class="warn-row">
            <strong>{w.water}</strong>
            <div class="warn-what">{w.reason}</div>
            <form method="POST" action="?/acceptWaterWarning" use:enhance={waterToast(w.water, 'Accepted', 'unacceptWaterWarning')}>
              <input type="hidden" name="id" value={w.id} />
              <button class="button button-secondary" type="submit">Accept</button>
            </form>
          </li>
        {/each}
        {#each data.warnings as w, i (i)}
          <li class="warn-row">
            <strong><CoffeeName name={w.coffee ?? 'Unknown coffee'} /></strong>
            <div class="text-muted">{w.at.replace('T', ' ')} · {w.method ?? 'Unknown method'}{w.grinder ? ` · ${w.grinder}` : ''}</div>
            <div class="warn-what">{w.reason}: {w.value}</div>
          </li>
        {/each}
      </ul>
      {#if accepted.length}
        <details class="accepted">
          <summary>Accepted ({accepted.length})</summary>
          <ul class="warn-list">
            {#each accepted as w (w.id)}
              <li class="warn-row">
                <strong>{w.water}</strong>
                <div class="text-muted">{w.reason}</div>
                <form method="POST" action="?/unacceptWaterWarning" use:enhance={waterToast(w.water, 'Moved back', 'acceptWaterWarning')}>
                  <input type="hidden" name="id" value={w.id} />
                  <button class="button button-secondary" type="submit">Undo</button>
                </form>
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    </details>
  {/if}

</div>
</SettingCard>

<SettingCard title="Export to BQ" id="export">
<div class="body">
  <p>Send the site's corrections and new coffees back to Bean Conqueror. You see every change before you download.</p>
  <p><a class="button button-secondary review" href={exportPage}>Export to BQ</a></p>
</div>
</SettingCard>

{#if data.untracked || data.lastBatch}
<SettingCard title="Bean matching" id="bean-matching">
<div class="body">
  {#if data.untracked}
    <HeadingAnchor id="not-tracked" level={3}>Not yet tracked ({data.untracked})</HeadingAnchor>
    <p class="text-muted">Beans in Bean Conqueror with no coffee here yet. Create them, or link them to coffees you already have.</p>
    <p><a class="button button-secondary review" href={review}>Review</a></p>
  {/if}
  {#if data.lastBatch}<LastBatch batch={data.lastBatch} />{/if}
</div>
</SettingCard>
{/if}

<SettingCard title="Flow data (automatic upload)" id="flow-data">
<div class="body">
  <p>
    Flow data for {s.joined} of {s.brewsWithFlow} brews · last upload <Stamp iso={s.lastUploadAt} />{#if s.waiting > 0}<br />
      {s.waiting} {s.waiting === 1 ? 'brew' : 'brews'} not on the site yet: import the Bean Conqueror .zip above to
      add {s.waiting === 1 ? 'it and its coffee' : 'them and their coffees'}{/if}
  </p>
  <ol>
    <li>In Bean Conqueror, open Settings → Visualizer.</li>
    <li>Choose a custom server and enter the URL <code>{data.uploadUrl}</code>.</li>
    <li><strong>Username:</strong> <code>{data.username}</code><br /><strong>Password:</strong> your upload key (below)</li>
    <li>Turn on "Upload each brewing automatically".</li>
    <li>Tap "Upload all brews" once to send your past brews.</li>
  </ol>
  <p class="text-muted">
    "Upload all" sends only brews Bean Conqueror hasn't uploaded before. If you tried another server first, those brews
    won't be sent again; edit and save a brew to resend it.
  </p>
  {#if form && 'uploadKey' in form && form.uploadKey}
    <p>Your upload key (shown once): <code>{form.uploadKey}</code></p>
    <p class="text-muted">Copy it into Bean Conqueror now. Regenerating stops the old key working.</p>
  {:else if form && 'uploadKeyError' in form && form.uploadKeyError}
    <p class="badge badge-urgent">{form.uploadKeyError}</p>
  {/if}
  {#if page.data.viewingAs}
    <p class="viewas-note">Not available while viewing as someone.</p>
  {:else}
  <form method="POST" action="?/newUploadKey" use:enhance>
    <button class="button button-secondary" type="submit">{data.hasUploadKey ? 'Regenerate key' : 'Generate key'}</button>
  </form>
  {/if}
</div>
</SettingCard>

<style>
  .body { padding: var(--space-3) var(--space-4) var(--space-4); }
  .body > :global(:first-child) { margin-top: 0; }
  .warnings { margin: var(--space-3) 0; }
  .warnings summary, .accepted summary { cursor: pointer; font-weight: 600; min-height: 44px; display: flex; align-items: center; }
  .warn-list { list-style: none; padding: 0; margin: 0; }
  .warn-row { padding: var(--space-3) 0; border-bottom: 1px solid var(--color-border); overflow-wrap: anywhere; }
  .warn-row:last-child { border-bottom: 0; }
  .warn-what { color: var(--color-urgent); font-weight: 600; }
  .bq-result { margin-top: var(--space-3); padding: var(--space-3) var(--space-4); border-radius: var(--radius); background: color-mix(in srgb, var(--color-accent) 10%, var(--color-surface)); }
  p.badge { white-space: normal; max-width: 100%; border-radius: var(--radius); padding: 0.3rem 0.8rem; }
  .bq-links { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: var(--space-3) 0 0; }
  .bq-links .button, .review { margin: 0; min-height: 44px; display: inline-flex; align-items: center; }
  .review { min-width: 7rem; justify-content: center; } /* the width LastBatch gives its Undo */
</style>
