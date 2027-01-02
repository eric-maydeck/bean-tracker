<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { page } from '$app/state';
  import { enhance } from '$app/forms';
  import { snapshot } from '$app/navigation';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import { bqExportQuery, parseBqExport } from '#lib/bqExportUrl.ts';
  import { counts, downloadLabel } from '#lib/bqExportRows.ts';
  import { asDateFormat, formatStamp } from '#lib/localDate.ts';
  import { matchesSearch } from '#lib/reviewRows.ts';
  import { refreshTracked, writeUrlParams } from '#lib/urlState.ts';

  let { data } = $props();
  const home = $derived(page.data.home);
  const view = $derived(data.view);
  const importHref = $derived(`${home}/account/bean-conqueror#brew-data`);
  const rows = $derived(view ? [...view.coffees.flatMap((c) => c.rows), ...view.newBeans] : []);

  // Only what was changed here. A tick holds while its row's values do, so it survives a reload of the list.
  let ticks = $state<Record<string, { sig: string; ticked: boolean }>>({});
  const isOn = (r: { key: string; sig: string; ticked: boolean }) => (ticks[r.key]?.sig === r.sig ? ticks[r.key].ticked : r.ticked);
  let error = $state<string | null>(null); // a refused save; gone at the next tick, so it stops covering the list
  const set = (r: { key: string; sig: string }, ticked: boolean) => {
    ticks[r.key] = { sig: r.sig, ticked };
    error = null;
  };
  // Every row, searched away or not: the server refuses a partial list.
  const picks = $derived(rows.map((r) => ({ key: r.key, sig: r.sig, ticked: isOn(r) })));
  const chosen = $derived(counts(picks));
  // Leaving and coming Back keeps the ticks.
  snapshot({ capture: () => $state.snapshot(ticks), restore: (v) => (ticks = v) });

  let q = $state(parseBqExport(page.url.searchParams).q);
  const search = () => writeUrlParams(new URLSearchParams(bqExportQuery({ q })));
  const found = <T extends { name: string; roaster: string }>(list: T[]) => new Set(list.filter((c) => matchesSearch(c, q)));
  const coffees = $derived(found(view?.coffees ?? []));
  const newBeans = $derived(found(view?.newBeans ?? []));
  // Like Select all, its buttons act on what the search shows.
  const formatRows = $derived([...coffees].flatMap((c) => c.rows.filter((r) => r.format)));
  function setAll(on: boolean) {
    for (const c of coffees) for (const r of c.rows) set(r, on);
    for (const n of newBeans) set(n, on);
  }

  // The coffee last clicked or focused is highlighted, to keep your place in a long list.
  let here = $state<number | null>(null);
  const place = (id: number) => (el: HTMLElement) => {
    const mark = () => { here = id; };
    el.addEventListener('click', mark);
    el.addEventListener('focusin', mark);
    return () => { el.removeEventListener('click', mark); el.removeEventListener('focusin', mark); };
  };

  // Notes that only grow show the old text once, then what is added under it. Null: they are replaced.
  const added = (from: string | null, to: string) => {
    const old = from?.trimEnd() ?? '';
    return !old ? to : to.startsWith(`${old}\n`) ? to.slice(old.length) : null;
  };

  let busy = $state(false);
  // Before that a tap would post the plain form, without the ticks.
  let mounted = $state(false);
  onMount(() => { mounted = true; });
  let restoreOpen = $state(false);
  let restore = $state<HTMLDetailsElement>();
</script>

<svelte:head>
  <title>Bean Tracker - Export to BQ</title>
</svelte:head>

<h1>Export to BQ</h1>

{#if !view}
  <p>Import your BQ data first. The site needs your latest export to build this one.</p>
  <p><a class="button action" href={importHref}>Import your BQ data</a></p>
{:else}
  <div class="built" class:notice={view.stale}>
    <div class="built-text">
      <p>Built from the BQ export you made on {formatStamp(view.exportedAt, asDateFormat(page.data.dateFormat), false)}.</p>
      <p>Restoring replaces everything in BQ, so anything logged there since then is lost.</p>
      {#if view.stale}<p><strong>This export is over a day old. Import a newer one first.</strong></p>{/if}
    </div>
    <a class="button action" class:button-secondary={!view.stale} href={importHref}>Import a newer export</a>
  </div>

  {#if view.notes.length}
    <details class="more">
      <summary>Not exported ({view.notes.length})</summary>
      <ul>
        {#each view.notes as note, i (i)}<li><CoffeeName text={note} /></li>{/each}
      </ul>
    </details>
  {/if}

  {#if !rows.length}
    <p>BQ already matches the site. There is nothing to export.</p>
    {#if error}<p class="problem" role="alert">{error}</p>{/if}
  {:else}
    <div class="tools">
      <div class="pair" data-button-row>
        <button class="button button-secondary" type="button" onclick={() => setAll(true)}>Select all</button>
        <button class="button button-secondary" type="button" onclick={() => setAll(false)}>Deselect all</button>
      </div>
      <input class="search-input" type="search" placeholder="Search name or roaster" aria-label="Search coffees" autocomplete="off" bind:value={q} oninput={search} />
    </div>

    <section class="group" hidden={!coffees.size}>
      <HeadingAnchor id="changes">Changes to beans ({coffees.size})</HeadingAnchor>
      {#if formatRows.length}
        <div class="notice format">
          <p id="format-note"><strong>{formatRows.length === 1 ? '1 change is' : `${formatRows.length} changes are`} formatting only.</strong> Same value, written differently, such as "{formatRows[0].from}" → "{formatRows[0].to}". Unticked to start with.</p>
          <div class="pair" data-button-row>
            <button class="button button-secondary" type="button" aria-describedby="format-note" onclick={() => formatRows.forEach((r) => set(r, true))}>Select these</button>
            <button class="button button-secondary" type="button" aria-describedby="format-note" onclick={() => formatRows.forEach((r) => set(r, false))}>Deselect these</button>
          </div>
        </div>
      {/if}
      <ul class="card list">
        {#each view.coffees as c (c.id)}
          <li class="coffee" class:here={here === c.id} hidden={!coffees.has(c)} {@attach place(c.id)}>
            <div class="line">
              <a href="{home}/coffees/{c.slug}" target="_blank" rel="noopener"><strong>{c.roaster} · <CoffeeName name={c.name} /></strong></a>
              {#if c.parts > 1}<span class="text-muted">Split into {c.parts}</span>{/if}
            </div>
            <ul class="changes" aria-label="Changes to {c.name}">
              {#each c.rows as r (r.key)}
                {@const notes = r.key.endsWith(':comment')}
                {@const more = notes ? added(r.from, r.to) : null}
                <li>
                  <label class="change">
                    <span class="tick"><input type="checkbox" checked={isOn(r)} onchange={(e) => set(r, e.currentTarget.checked)} /></span>
                    <span class="what"><span class="text-muted">{r.label}</span> <span class:notes>{#if more !== null}{r.from?.trimEnd() ?? '(blank) → '}<strong class="added">{more}</strong>{:else}{r.from ?? '(blank)'}{notes ? '\n→ ' : ' → '}<strong>{r.to}</strong>{/if}{#if r.format}<span class="badge badge-warm">Formatting only</span>{/if}</span></span>
                  </label>
                </li>
              {/each}
            </ul>
          </li>
        {/each}
      </ul>
    </section>

    <section class="group" hidden={!newBeans.size}>
      <HeadingAnchor id="not-in-bq">Not in BQ yet ({newBeans.size})</HeadingAnchor>
      <ul class="card list new">
        {#each view.newBeans as n (n.key)}
          <li class:here={here === n.id} hidden={!newBeans.has(n)} {@attach place(n.id)}>
            <label class="tick"><input type="checkbox" aria-label="Add {n.name} ({n.roaster})" checked={isOn(n)} onchange={(e) => set(n, e.currentTarget.checked)} /></label>
            <div class="bean">
              <div class="line">
                <a href="{home}/coffees/{n.slug}" target="_blank" rel="noopener"><strong>{n.roaster} · <CoffeeName name={n.name} /></strong></a>
              </div>
              {#if n.looksLike !== null}<div class="looks">BQ already has a bean that looks like this: <CoffeeName name={n.looksLike} />. Tick to add it anyway.</div>{/if}
            </div>
          </li>
        {/each}
      </ul>
    </section>
    {#if !coffees.size && !newBeans.size}<p class="text-muted">No coffees match your search.</p>{/if}

    <details class="more" id="restore" bind:open={restoreOpen} bind:this={restore}>
      <summary>How to restore in BQ</summary>
      <ol>
        <li>Make a fresh export in BQ and keep that file: importing it again is the way back.</li>
        <li>If anything changed since the date shown, import that file here first.</li>
        <li>Download, and move the zip to the phone.</li>
        <li>Import it in BQ (menu &gt; Settings &gt; General &gt; Import). It replaces everything in the app.</li>
        <li>Enter your Visualizer login, brew-by-weight webhook login and AI key again if you use them; the file leaves them out.</li>
        <li>Check the counts, then import once more here so new beans link to their coffees.</li>
      </ol>
      <p>Photos on this phone stay; a new phone won't have them.</p>
    </details>

    <form
      class="submit"
      method="POST"
      action="?/saveChoices"
      enctype="multipart/form-data"
      use:enhance={({ formData }) => {
        formData.set('picks', JSON.stringify(picks));
        busy = true;
        error = null;
        return async ({ result }) => {
          if (result.type === 'success') {
            location.assign(`${home}/account/bean-conqueror/export/download?list=${result.data!.list}`);
            restoreOpen = true;
            await tick();
            restore?.scrollIntoView({ block: 'center' });
          } else {
            error = result.type === 'failure' ? String(result.data?.error) : 'Could not build the export.';
            await refreshTracked();
          }
          busy = false;
        };
      }}
    >
      {#if error}<p class="problem" role="alert">{error}</p>{/if}
      <div class="save-island">
        <button class="button" type="submit" disabled={!mounted || busy || (!chosen.changes && !chosen.newBeans)}>{downloadLabel(chosen)}</button>
      </div>
    </form>
  {/if}
{/if}

<style>
  .action { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; margin: 0; }
  .built { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-5); margin-bottom: var(--space-4); }
  .built-text { flex: 1 1 18rem; max-width: 46rem; }
  .built-text p { margin: 0; }
  .built.notice { max-width: none; }
  .built strong { color: var(--chip-text); }
  .more { margin: var(--space-3) 0; overflow-wrap: anywhere; }
  .more summary { cursor: pointer; font-weight: 600; line-height: 1.5rem; padding: 0.625rem 0; }
  .more ol, .more ul { margin: 0; }
  .tools { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
  .pair { display: flex; gap: var(--space-2); }
  .pair .button { margin: 0; min-height: 44px; }
  .search-input { flex: 1 1 16rem; min-width: 0; margin: 0; }
  .group { container-type: inline-size; margin-top: var(--space-6); }
  .list { list-style: none; margin: 0; padding: 0; overflow-wrap: anywhere; }
  /* Over a thousand coffees can be listed: the browser skips layout and paint for the ones off screen. */
  .list > li { content-visibility: auto; contain-intrinsic-size: auto 7rem; padding: var(--space-3); border-bottom: 1px solid var(--color-border); }
  .list > li[hidden] { display: none; }
  .list > li.here { background: color-mix(in srgb, var(--color-accent) 16%, var(--color-surface)); box-shadow: inset 4px 0 0 var(--color-accent); }
  .list > li:last-child { border-bottom: 0; }
  .format { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-5); max-width: none; margin-bottom: var(--space-3); overflow-wrap: anywhere; }
  .format p { flex: 1 1 18rem; margin: 0; }
  .line a { display: inline-flex; align-items: center; }
  .changes { list-style: none; margin-block: 0; padding: 0; }
  /* Solid, with dark text in both themes: the warm badge's own text is under 3:1 on white. */
  .what .badge { margin-left: var(--space-2); background: var(--color-warm); color: #1d1712; }
  /* The box lines up with the coffee's name; its tap area reaches into the card's padding. */
  .changes, .new .tick { margin-left: calc(-1 * var(--space-3)); }
  .coffee .line { min-height: 2rem; }
  .change { display: inline-flex; max-width: 100%; margin: 0; cursor: pointer; font-weight: 400; }
  .tick { display: flex; flex: none; justify-content: center; align-items: center; width: 44px; height: 44px; margin: 0; cursor: pointer; }
  .tick input { width: 1.15rem; height: 1.15rem; margin: 0; flex: none; accent-color: var(--color-accent); }
  .what { display: grid; grid-template-columns: 9rem minmax(0, 1fr); align-items: baseline; gap: 0 var(--space-3); min-width: 0; align-self: center; padding: var(--space-1) 0; }
  .notes { white-space: pre-wrap; } /* BQ notes and comments keep their line breaks */
  .added { color: color-mix(in srgb, var(--div-high-ink) 85%, var(--color-text)); } /* 4.5:1 on a highlighted row too */
  .new > li { display: flex; align-items: flex-start; contain-intrinsic-size: auto 4rem; }
  .new > li[hidden] { display: none; }
  .bean { flex: 1; min-width: 0; }
  .line { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--space-3); min-height: 44px; }
  .looks { color: var(--chip-text); font-size: 0.9rem; }
  /* Sticky like the review page's submit, so the button stays on screen however long the list is. */
  .submit { position: sticky; z-index: 40; bottom: calc(var(--bar-h, env(safe-area-inset-bottom, 0px)) + var(--space-3)); margin-top: var(--space-5); text-align: center; pointer-events: none; }
  .submit > * { pointer-events: auto; }
  .submit .save-island { margin-top: 0; }
  .problem { width: fit-content; max-width: 100%; margin: 0 auto var(--space-2); padding: var(--space-2) var(--space-4); border-radius: var(--radius); background: color-mix(in srgb, var(--color-urgent) 12%, var(--color-surface)); border: 1px solid var(--color-urgent); box-shadow: var(--shadow-hover); overflow-wrap: anywhere; }

  @media (max-width: 640px) {
    .pair { flex: 1 1 100%; }
    .pair .button { flex: 1; }
    .line a, .coffee .line { min-height: 44px; }
  }
  @container (max-width: 34rem) {
    .what { grid-template-columns: minmax(0, 1fr); }
    .what > .text-muted { font-size: 0.85rem; line-height: 1.3; }
  }
</style>
