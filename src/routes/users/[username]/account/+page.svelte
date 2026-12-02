<script lang="ts">
  import Stamp from '#lib/components/Stamp.svelte';
  import { enhance } from '$app/forms';
  import { refreshTracked } from '#lib/urlState.ts';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import { labelTip } from '#lib/components/labelTip.ts';
  import Icon from '#lib/components/Icon.svelte';
  import BeanTriage from './BeanTriage.svelte';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import { showToast } from '#lib/toast.svelte.ts';
  import { postAction } from '#lib/postAction.ts';
  import { page } from '$app/state';
  import { DATE_FORMAT_LABEL, type DateFormat } from '#lib/localDate.ts';
  import { parseAccount } from '#lib/accountUrl.ts';
  import { importSummary } from '#lib/importSummary.ts';
  import { loadChoice, serializeChoice } from '#lib/rememberedChoice.ts';
  import SecurityBlock from './SecurityBlock.svelte';
  const home = $derived(page.data.home);
  let { data: all, form } = $props();
  // Non-owner accounts get only the security block; the owner-only sections below render behind all.owner.
  const data = $derived(all as Extract<typeof all, { owner: true }>);
  // Visibility: Private disables the checkboxes but keeps them checked (and posts them via hidden inputs), so Public restores them.
  const VIS_SECTIONS = [['coffees', 'Coffees and backlog'], ['stats', 'Stats'], ['recaps', 'Recaps'], ['recipes', 'Recipes'], ['water', 'Water'], ['gear', 'Gear'], ['pick', 'Pick for me']] as const;
  let newName = $state(page.params.username ?? '');
  let vis = $state(data.visibility);
  let visChecked = $state<string[]>([...data.publicSections]);
  const saveVisibility: import('$app/forms').SubmitFunction = () => async ({ result, update }) => {
    await update({ navigate: false, reset: false });
    if (result.type === 'success') showToast('Visibility saved.');
  };
  const saveRename: import('$app/forms').SubmitFunction = () => async ({ result, update }) => {
    await update();
    if (result.type === 'success' || result.type === 'redirect') showToast('Username changed. Sign in with your new name from now on.');
  };
  // A short toast when a dose/ratio add or remove saved, with Undo (the opposite action on the same value).
  const toasting = (say: (v: string) => string, reverse: string): import('$app/forms').SubmitFunction => ({ formData }) => {
    const v = String(formData.get('value') ?? '').trim();
    return async ({ result, update }) => {
      await update({ navigate: false });
      if (result.type !== 'success') return;
      showToast(say(v), {
        undo: () => postAction(`?/${reverse}`, { value: v })
      });
    };
  };
  // A water warning's Accept or Undo toasts with Undo (the opposite action on the same water).
  const waterToast = (name: string, say: string, reverse: string): import('$app/forms').SubmitFunction => ({ formData }) => {
    const id = String(formData.get('id'));
    return async ({ result, update }) => {
      await update({ navigate: false });
      if (result.type === 'success') showToast(`${say} "${name}".`, { undo: () => postAction(`?/${reverse}`, { id }) });
    };
  };
  // Time and Stats settings: a select saves on change, toasts with Undo (the previous value posted back), and a bad value
  // shows its error in the panel. `settings` holds what is saved; the select follows it after each save.
  type SettingName = 'brewingZone' | 'displayZone' | 'dateFormat' | 'defaultCaffeine';
  const SETTING_LABEL: Record<SettingName, string> = { brewingZone: 'Brewing timezone', displayZone: 'Display timezone', dateFormat: 'Date format', defaultCaffeine: 'Default caffeine filter' };
  const SETTING_ACTION: Record<SettingName, string> = { brewingZone: 'setBrewingZone', displayZone: 'setDisplayZone', dateFormat: 'setDateFormat', defaultCaffeine: 'setDefaultCaffeine' };
  const FORMAT_OPTIONS = (Object.keys(DATE_FORMAT_LABEL) as DateFormat[]).map((k) => [k, DATE_FORMAT_LABEL[k]] as const);
  const CAFFEINE_OPTIONS = [['caffeinated', 'Caffeinated'], ['decaf', 'Decaf'], ['all', 'All']] as const;
  const shown = (name: SettingName, v: string) =>
    name === 'dateFormat' ? DATE_FORMAT_LABEL[v as DateFormat] : v === 'browser' ? 'Browser time' : name === 'defaultCaffeine' ? v[0].toUpperCase() + v.slice(1) : v;
  let settingError = $state<{ name: SettingName; text: string } | null>(null);
  const saveSetting = (name: SettingName): import('$app/forms').SubmitFunction => ({ formData }) => {
    const before = data.settings[name];
    const v = String(formData.get('value') ?? '');
    return async ({ result, update }) => {
      if (result.type === 'failure') {
        settingError = { name, text: `Could not save ${SETTING_LABEL[name].toLowerCase()}.` };
        (document.getElementById(`set-${name}`) as HTMLSelectElement).value = before; // back to what is saved
        return;
      }
      settingError = null;
      await update({ reset: false, navigate: false });
      if (result.type !== 'success') return;
      showToast(`${SETTING_LABEL[name]} set to ${shown(name, v)}.`, {
        undo: async () => {
          const body = new FormData();
          body.set('value', before);
          const res = await fetch(`?/${SETTING_ACTION[name]}`, { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
          const out = (await res.json().catch(() => null)) as { type?: string } | null;
          if (out?.type !== 'success') throw new Error('Could not undo that.');
          await refreshTracked();
        }
      });
    };
  };
  const fmt = (r: number) => String(Math.round(r * 10) / 10); // 16.67 -> 16.7

  // ✕ confirms in a dialog; "Don't ask again" is remembered per browser.
  const SKIP_KEY = 'account-skip-remove-confirm';
  let pending = $state<{ form: HTMLFormElement; label: string } | null>(null);
  let dontAsk = $state(false);
  function ask(e: MouseEvent, label: string) {
    let skip = false;
    try { skip = loadChoice(localStorage.getItem(SKIP_KEY), ['skip'], Date.now(), Infinity) === 'skip'; } catch { /* storage blocked: ask */ }
    if (skip) return;
    e.preventDefault();
    pending = { form: (e.currentTarget as HTMLButtonElement).form!, label };
  }
  function confirmRemove() {
    const f = pending!.form;
    if (dontAsk) try { localStorage.setItem(SKIP_KEY, serializeChoice('skip', Date.now())); } catch { /* ignore */ }
    pending = null;
    f.requestSubmit();
  }

  const s = $derived(data.status);
  // Household size: a failure shows here (not as the page-level form error above the upload); a save toasts with Undo.
  let householdError = $state<string | null>(null);
  const saveHousehold: import('$app/forms').SubmitFunction = ({ formData }) => {
    const before = data.householdSize;
    const n = String(formData.get('householdSize') ?? '').trim();
    return async ({ result, update }) => {
      if (result.type === 'failure') {
        householdError = String(result.data?.error ?? 'Could not save that');
        return;
      }
      householdError = null;
      await update({ navigate: false });
      if (result.type !== 'success') return;
      showToast(`Household size set to ${n}.`, {
        undo: async () => {
          const body = new FormData();
          body.set('householdSize', String(before));
          const res = await fetch('?/updateHouseholdSize', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
          const out = (await res.json().catch(() => null)) as { type?: string } | null;
          if (out?.type !== 'success') throw new Error('Could not undo that.');
          await refreshTracked();
        }
      });
    };
  };
  let picked = $state<string | null>(null);
  let tooBig = $state(false);
  let submitting = $state(false);
  const summary = $derived(form && 'changes' in form && form.changes ? importSummary(form.changes) : null);
</script>

<svelte:head>
  <title>Bean Tracker - Account</title>
</svelte:head>

{#snippet setting(name: SettingName, hint: string, options: readonly (readonly [string, string])[])}
  <form class="form-field set-field" method="POST" action="?/{SETTING_ACTION[name]}" use:enhance={saveSetting(name)}>
    <label for="set-{name}">{SETTING_LABEL[name]}</label>
    <select id="set-{name}" name="value" value={data.settings[name]} onchange={(e) => e.currentTarget.form?.requestSubmit()}>
      {#each options as [v, label] (v)}<option value={v}>{label}</option>{/each}
    </select>
    <small class="text-muted">{hint}</small>
    {#if settingError?.name === name}<p class="badge badge-urgent" role="alert">{settingError.text}</p>{/if}
  </form>
{/snippet}

<h1>Account</h1>

{#if all.owner && all.setupIncomplete}<p><a class="button button-secondary" href="{home}/setup">Finish setting up</a></p>{/if}

{#if all.security}<SecurityBlock security={all.security} {form} />{/if}

<section data-row-scope class="chart-panel" data-section="rename">
  <HeadingAnchor id="username">Username</HeadingAnchor>
  <p class="text-muted">Your page lives at /users/{page.params.username}. Links to your old names keep working, and nobody else can take those names.{#if all.owner}{' '}Bean Conqueror uploads keep working; update the username in its settings when you can.{/if}</p>
  <form method="POST" action="?/rename" use:enhance={saveRename}>
    <label class="rename-field">New username
      <input name="username" bind:value={newName} autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="30" required />
    </label>
    {#if form && 'renameError' in form && form.renameError}<p class="badge badge-urgent" role="alert">{form.renameError}</p>{/if}
    <div class="form-actions"><button class="button button-solid button-success" type="submit" disabled={newName.trim().toLowerCase() === page.params.username}>Save</button></div>
  </form>
</section>

{#if all.owner}
<section data-row-scope class="chart-panel" data-section="visibility">
  <HeadingAnchor id="visibility">Visibility</HeadingAnchor>
  <p class="text-muted">Public lets visitors open the checked sections of your page. Private hides all of them. Signed in as you, you always see everything.</p>
  <form method="POST" action="?/visibility" use:enhance={saveVisibility}>
    <div class="vis-switch" role="radiogroup" aria-label="Visibility">
      <label><input type="radio" name="visibility" value="public" bind:group={vis} /> Public</label>
      <label><input type="radio" name="visibility" value="private" bind:group={vis} /> Private</label>
    </div>
    <div class="vis-sections" role="group" aria-label="Public sections">
      {#each VIS_SECTIONS as [key, label] (key)}
        <label><input type="checkbox" name="section" value={key} bind:group={visChecked} disabled={vis === 'private'} /> {label}</label>
      {/each}
    </div>
    {#if vis === 'private'}{#each visChecked as key (key)}<input type="hidden" name="section" value={key} />{/each}{/if}
    <p class="text-muted">Coffee names from hidden sections still show elsewhere, without links.</p>
    {#if form && 'visError' in form && form.visError}<p class="badge badge-urgent" role="alert">{form.visError}</p>{/if}
    <div class="form-actions"><button class="button button-solid button-success" type="submit">Save</button></div>
  </form>
</section>

<div class="acct">
<div>
<section data-row-scope class="chart-panel">
  <HeadingAnchor id="bean-conqueror">Bean Conqueror</HeadingAnchor>

  <HeadingAnchor id="brew-data" level={3}>Brew data (zip)</HeadingAnchor>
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

  <HeadingAnchor id="flow-data" level={3}>Flow data (automatic upload)</HeadingAnchor>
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
</section>

<section data-row-scope class="chart-panel" data-section="household">
  <HeadingAnchor id="household">Household</HeadingAnchor>
  <p class="text-muted">Per-person stats divide your totals by this number: an even split, since Bean Conqueror doesn't record who brewed.</p>
  <form class="bn-add" method="POST" action="?/updateHouseholdSize" use:enhance={saveHousehold}>
    <label for="household-size">Household size</label>
    <input id="household-size" name="householdSize" type="number" min="1" max="20" step="1" inputmode="numeric" value={data.householdSize} required />
    <button class="button button-solid button-success" type="submit">Save</button>
  </form>
  {#if householdError}<p class="badge badge-urgent" role="alert">{householdError}</p>{/if}
</section>

</div>
<div>
<section data-row-scope class="chart-panel">
  <HeadingAnchor id="recipes">Recipes</HeadingAnchor>
  <p>{data.recipes.saved} saved · {data.recipes.groups} found in your brews.</p>
  <p><a class="button button-secondary" href="{home}/recipes">Open recipes</a></p>
</section>

<section data-row-scope class="chart-panel" data-section="brew-now">
  <HeadingAnchor id="brew-now">Brew now</HeadingAnchor>
  <p class="text-muted">The dose and ratio choices on each coffee's Brew now page, up to 6 of each.</p>

  <HeadingAnchor id="doses" level={3}>Doses (g)</HeadingAnchor>
  <ul class="bn-list">
    {#each data.doses as d (d)}
      <li>
        <form method="POST" action="?/removeDose" use:enhance={toasting((v) => `Removed ${v}g.`, 'addDose')}>
          <input type="hidden" name="value" value={d} />
          <strong class="bn-dose">{d}g</strong>
          <span class="bn-cells">
            {#each data.ratios.ratios as r (r)}
              <span class="bn-cell"><span class="text-muted">1:{fmt(r)}</span><span>{Math.round(d * r)}g</span></span>
            {/each}
          </span>
          <button class="button button-ghost button-icon" type="submit" aria-label="Remove {d}g" onclick={(e) => ask(e, `${d}g`)}><Icon name="x" /></button>
        </form>
      </li>
    {/each}
  </ul>
  <form class="bn-add" method="POST" action="?/addDose" use:enhance={toasting((v) => `Added ${v}g.`, 'removeDose')}>
    <input name="value" type="text" inputmode="decimal" aria-label="New dose in grams" placeholder="18" /><span>g</span>
    <button class="button button-secondary" type="submit">Add</button>
  </form>
  {#if form && 'listError' in form && form.list === 'doses'}<p class="badge badge-urgent" role="alert">{form.listError}</p>{/if}

  <HeadingAnchor id="ratios" level={3}>Ratios</HeadingAnchor>
  <ul class="bn-list">
    {#each data.ratios.ratios as r (r)}
      <li>
        <form method="POST" action="?/removeRatio" use:enhance={toasting((v) => `Removed 1:${fmt(Number(v))}.`, 'addRatio')}>
          <input type="hidden" name="value" value={r} />
          <strong class="bn-dose">1:{fmt(r)}</strong>
          <button class="button button-ghost button-icon" type="submit" aria-label="Remove 1:{fmt(r)}" onclick={(e) => ask(e, `1:${fmt(r)}`)}><Icon name="x" /></button>
        </form>
      </li>
    {/each}
  </ul>
  <form class="bn-add" method="POST" action="?/addRatio" use:enhance={toasting((v) => `Added 1:${fmt(Number(v))}.`, 'removeRatio')}>
    <span aria-hidden="true">1:</span>
    <input name="value" type="text" inputmode="decimal" aria-label="New ratio, water per 1 of coffee" placeholder="16" />
    <button class="button button-secondary" type="submit">Add</button>
  </form>
  {#if form && 'listError' in form && form.list === 'ratios'}<p class="badge badge-urgent" role="alert">{form.listError}</p>{/if}
  {#if data.ratios.derived}<p class="text-muted">From your brews: your most common ratios over the last year. Editing the list makes it yours.</p>{/if}
</section>
<section data-row-scope class="chart-panel" data-section="time">
  <HeadingAnchor id="time">Time</HeadingAnchor>
  {@render setting('brewingZone', 'Where day and hour lines are drawn in your stats', data.zones.map((z) => [z.value, z.label] as const))}
  {@render setting('displayZone', 'How update and upload times are shown', [['browser', 'Browser time'], ...data.zones.map((z) => [z.value, z.label] as const)])}
  {@render setting('dateFormat', 'How dates and times are written', FORMAT_OPTIONS)}
</section>
<section data-row-scope class="chart-panel" data-section="stats-settings">
  <HeadingAnchor id="stats-settings">Stats</HeadingAnchor>
  {@render setting('defaultCaffeine', 'What the Stats Caffeine filter shows when it is on Default', CAFFEINE_OPTIONS)}
</section>
</div>
</div>
{/if}

{#if all.owner && pending}
  <div class="modal-backdrop">
    <div class="modal bn-confirm" role="dialog" aria-modal="true" aria-labelledby="bn-confirm-title">
      <h2 id="bn-confirm-title">Remove {pending.label}?</h2>
      <div class="form-field form-field-checkbox">
        <label><input type="checkbox" bind:checked={dontAsk} /> Don't ask again</label>
      </div>
      <div class="action-buttons">
        <button class="button button-danger" type="button" onclick={confirmRemove}>Remove</button>
        <button class="button button-secondary" type="button" onclick={() => (pending = null)}>Cancel</button>
      </div>
    </div>
  </div>
{/if}

<style>
  /* Wide screens: Bean Conqueror and Household left, Recipes and Brew now right. */
  @media (min-width: 1100px) {
    .acct { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 var(--space-4); align-items: start; }
  }
  .warnings { margin: var(--space-3) 0; }
  .warnings summary, .accepted summary { cursor: pointer; font-weight: 600; min-height: 44px; display: flex; align-items: center; }
  .warn-list { list-style: none; padding: 0; margin: 0; }
  .warn-row { padding: var(--space-3) 0; border-bottom: 1px solid var(--color-border); overflow-wrap: anywhere; }
  .warn-row:last-child { border-bottom: 0; }
  .warn-what { color: var(--color-urgent); font-weight: 600; }
  .rename-field { display: grid; gap: var(--space-1); max-width: 24rem; margin-bottom: var(--space-3); }
  .vis-switch, .vis-sections { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin-bottom: var(--space-3); }
  .vis-switch label, .vis-sections label { display: inline-flex; align-items: center; gap: var(--space-2); min-height: 44px; }
  .vis-sections label:has(:disabled) { color: var(--color-text-muted, inherit); }
  .set-field { margin-bottom: var(--space-3); }
  .set-field select { min-width: 0; max-width: 100%; }
  .bn-cells { display: flex; flex-wrap: wrap; flex: 0 1 auto; gap: var(--space-1) var(--space-4); padding: var(--space-2) 0; min-width: 0; }
  .bn-cell { display: flex; flex-direction: column; min-width: 3.75rem; line-height: 1.3; }
  .bn-cell .text-muted { font-size: 0.8rem; }
  .bn-confirm { max-width: 24rem; }
  .bq-upload { display: flex; flex-wrap: nowrap; align-items: center; gap: var(--space-2) var(--space-4); }
  .bq-pick { display: flex; flex: 1; align-items: center; gap: var(--space-1) var(--space-3); min-width: 0; }
  .bq-choose, .bq-go { position: relative; min-height: 44px; margin: 0; display: inline-flex; align-items: center; justify-content: center; }
  .bq-choose:focus-within { outline: 2px solid var(--color-accent); outline-offset: 2px; }
  .bq-file { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Both labels share one cell, so "Importing…" never changes the button's size. */
  .bq-go { display: inline-grid; padding-inline: var(--space-5, 1.5rem); }
  .bq-go > span { grid-area: 1 / 1; }
  .bq-hide { visibility: hidden; }
  .bq-result { margin-top: var(--space-3); padding: var(--space-3) var(--space-4); border-radius: var(--radius); background: color-mix(in srgb, var(--color-accent) 10%, var(--color-surface)); }
  .bq-nothing { margin: 0; }
  .bq-nothing ~ ul { margin-top: var(--space-2); }
  /* The global .badge never wraps: these messages are sentences. */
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
