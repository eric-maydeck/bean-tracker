<script lang="ts">
  import Stamp from '#lib/components/Stamp.svelte';
  import { enhance } from '$app/forms';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import { labelTip } from '#lib/components/labelTip.ts';
  import BeanTriage from '../BeanTriage.svelte';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import { showToast } from '#lib/toast.svelte.ts';
  import { postAction } from '#lib/postAction.ts';
  import { page } from '$app/state';
  import { parseAccount } from '#lib/accountUrl.ts';
  import { importSummary } from '#lib/importSummary.ts';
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
  let picked = $state<string | null>(null);
  let tooBig = $state(false);
  let submitting = $state(false);
  const summary = $derived(form && 'changes' in form && form.changes ? importSummary(form.changes) : null);
</script>

<svelte:head>
  <title>Bean Tracker - Bean Conqueror</title>
</svelte:head>

<h1>Bean Conqueror</h1>
<p class="lead">Bring your Bean Conqueror brews in, and match its beans to your coffees.</p>

<SettingCard title="Brew data (zip)" id="brew-data">
<div class="body">
  <p class="text-muted">Last updated: <Stamp iso={data.lastImportedAt} /></p>
  <form
    class="bq-upload"
    method="POST"
    action="?/importBeanConqueror"
    enctype="multipart/form-data"
    use:enhance={() => {
      submitting = true;
      return async ({ result, update }) => {
        await update({ navigate: false });
        submitting = false;
        // update() resets the form (and its file input) only on success; after an error the file is still there to retry.
        if (result.type === 'success') picked = null;
      };
    }}
  >
    <div class="bq-pick">
      <label class="button button-secondary bq-choose">
        Choose export
        <!-- The server drops bodies over 20 MB (BODY_SIZE_LIMIT) with a bare error: stop them here.
             Must match MAX_UPLOAD_BYTES in src/lib/server/beanConquerorJson.ts. -->
        <input
          class="sr-only"
          type="file"
          name="file"
          accept=".zip"
          required
          onchange={(e) => {
            const input = e.currentTarget;
            const f = input.files?.[0] ?? null;
            const big = (f?.size ?? 0) > 20 * 1024 * 1024;
            input.setCustomValidity(big ? 'Over 20 MB: upload Beanconqueror.zip (the regular export, not the one with photos)' : '');
            picked = f && !big ? f.name : null;
            tooBig = big;
          }}
        />
      </label>
      <span class="bq-file" class:text-muted={!picked} use:labelTip={picked ?? undefined}>{picked ?? 'No file chosen'}</span>
    </div>
    <button class="button bq-go" type="submit" disabled={!picked || submitting}>
      <span class:bq-hide={submitting}>Import</span>
      <span class="bq-busy" class:bq-hide={!submitting} aria-hidden={!submitting}>Importing…</span>
    </button>
  </form>
  {#if tooBig}
    <p class="badge badge-urgent">Over 20 MB: upload Beanconqueror.zip (the regular export, not the one with photos)</p>
  {/if}
  {#if form && 'importError' in form && form.importError}
    <p class="badge badge-urgent"><CoffeeName text={form.importError} /></p>
  {:else if summary}
    <div class="bq-result" role="status">
      {#if summary.headline}<p class="bq-nothing">{summary.headline}</p>{/if}
      {#if summary.lines.length}
        <ul>
          {#each summary.lines as line (line)}<li>{line}</li>{/each}
        </ul>
      {/if}
      <p class="bq-links">
        <a class="button button-secondary" href="{home}/stats">See your stats</a>
        {#if form && 'changes' in form && form.changes && form.changes.untracked.total > 0}
          <a class="button button-ghost" href="#not-tracked">Review untracked beans</a>
        {/if}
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

{#if data.unmatchedBeans.total > 0}
<SettingCard title="Bean matching" id="bean-matching">
<div class="body">
  <BeanTriage
    unmatched={data.unmatchedBeans}
    showAll={parseAccount(page.url.searchParams).untracked === 'all'}
    linkable={data.linkableCoffees}
    roastLevels={data.roastLevels}
    roasters={data.roasters}
    roasterImages={data.roasterImages}
    origins={data.origins}
    processingMethods={data.processingMethods}
    restHistory={data.restHistory}
    subscriptions={data.subscriptions}
    formError={form && 'error' in form && form.error ? String(form.error) : null}
  />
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
    <li>Username: <code>{data.username}</code>. Password: your upload key (below).</li>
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
  <form method="POST" action="?/newUploadKey" use:enhance>
    <button class="button button-secondary" type="submit">{data.hasUploadKey ? 'Regenerate key' : 'Generate key'}</button>
  </form>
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
  .bq-upload { display: flex; flex-wrap: nowrap; align-items: center; gap: var(--space-2) var(--space-4); }
  .bq-pick { display: flex; flex: 1; align-items: center; gap: var(--space-1) var(--space-3); min-width: 0; }
  .bq-choose, .bq-go { position: relative; min-height: 44px; margin: 0; display: inline-flex; align-items: center; justify-content: center; }
  .bq-choose:focus-within { outline: 2px solid var(--color-accent); outline-offset: 2px; }
  .bq-file { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bq-go { display: inline-grid; padding-inline: var(--space-5, 1.5rem); }
  .bq-go > span { grid-area: 1 / 1; }
  .bq-hide { visibility: hidden; }
  .bq-result { margin-top: var(--space-3); padding: var(--space-3) var(--space-4); border-radius: var(--radius); background: color-mix(in srgb, var(--color-accent) 10%, var(--color-surface)); }
  .bq-nothing { margin: 0; }
  .bq-nothing ~ ul { margin-top: var(--space-2); }
  p.badge { white-space: normal; max-width: 100%; border-radius: var(--radius); padding: 0.3rem 0.8rem; }
  .bq-result ul { margin: 0; padding-left: 1.2em; }
  .bq-links { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: var(--space-3) 0 0; }
  .bq-links .button { margin: 0; min-height: 44px; display: inline-flex; align-items: center; }
  @media (max-width: 600px) {
    .bq-upload { flex-direction: column; align-items: stretch; }
    .bq-pick { flex-direction: column; align-items: stretch; }
    .bq-file { text-align: center; white-space: normal; overflow-wrap: anywhere; }
  }
</style>
