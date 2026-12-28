<script lang="ts">
  import { untrack } from 'svelte';
  import { page } from '$app/state';
  import { enhance } from '$app/forms';
  import AddedToast from '#lib/components/AddedToast.svelte';
  import CoffeeForm from '#lib/components/CoffeeForm.svelte';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import Stamp from '#lib/components/Stamp.svelte';
  import { classifyBags } from '#lib/bagMatch.ts';
  import { commitChanges } from '#lib/coffeeToast.ts';
  import { importSummary } from '#lib/importSummary.ts';
  import { postAction } from '#lib/postAction.ts';
  import {
    conflicts, createdText, initialChoices, keepChoices, keptText, lastBatchText, matchesSearch, missingRoaster, reconcile, roasterChoice, selectAll,
    submitLabel, toRows, withRoasters, type RowChoice
  } from '#lib/reviewRows.ts';
  import { parseReview, reviewQuery } from '#lib/reviewUrl.ts';
  import { showToast } from '#lib/toast.svelte.ts';
  import { refreshTracked, writeUrlParams } from '#lib/urlState.ts';
  import type { CoffeeRow } from '#lib/types.ts';
  import BagRow from './BagRow.svelte';

  let { data, form } = $props();
  const home = $derived(page.data.home);

  // Typed roasters as one string, so matching reruns when one changes and not on every tick.
  let choices = $state.raw(new Map<string, RowChoice>());
  const typed = $derived(JSON.stringify([...choices].flatMap(([id, c]) => (c.roaster.trim() ? [[id, c.roaster]] : []))));
  const bags = $derived(withRoasters(data.bags, new Map(JSON.parse(typed)), data.roasters));
  const matches = $derived(classifyBags(bags, data.coffees));
  const linkableIds = $derived(new Set(data.linkableCoffees.map((c) => c.id)));
  const coffees = $derived(new Map(data.coffees.map((c) => [c.id, c])));

  // Filled here for the server render, then again whenever the data reloads.
  const start = () => (choices = initialChoices(bags, matches));
  start();
  // Every choice made here, rows now gone too: Undo brings a dismissed bag back as it was.
  let seen = new Map<string, RowChoice>();
  $effect.pre(() => {
    data.bags;
    data.linkableCoffees;
    untrack(() => {
      seen = new Map([...seen, ...choices]);
      choices = seen; // first, so a returning row's typed roaster is matched
      choices = keepChoices(bags, matches, seen, linkableIds);
    });
  });

  const url = parseReview(page.url.searchParams);
  let q = $state(url.q);
  function search() {
    writeUrlParams(new URLSearchParams(reviewQuery({ ...url, q })));
  }

  const visible = $derived(new Set(bags.filter((b) => matchesSearch(b, q)).map((b) => b.id)));
  // A row stays in the group it loaded in, so typing a roaster doesn't move it away from under the person.
  const loaded = $derived(classifyBags(data.bags, data.coffees));
  const groups = $derived([
    { id: 'maybe-on-site', title: 'Maybe already on your site', bags: data.bags.filter((b) => loaded.get(b.id)!.kind !== 'new') },
    { id: 'new-coffees', title: 'New coffees', bags: data.bags.filter((b) => loaded.get(b.id)!.kind === 'new') }
  ]);
  const byId = $derived(new Map(bags.map((b) => [b.id, b])));
  const knownRoasters = $derived([...new Set([...data.roasters, ...data.bags.flatMap((b) => (b.roaster ? [b.roaster] : []))])]);

  const clashes = $derived(conflicts(choices));
  const roasterless = $derived(missingRoaster(bags, choices));
  const selected = $derived(data.bags.filter((b) => choices.get(b.id)?.ticked).length);
  // The first row in page order that stops the submit, for "Show it".
  const blocked = $derived(groups.flatMap((g) => g.bags).find((b) => (clashes.size ? clashes : roasterless).has(b.id))?.id);

  let skipped = $state(0);
  function patch(id: string, p: Partial<RowChoice>) {
    skipped = 0;
    choices = new Map(choices).set(id, { ...choices.get(id)!, ...p });
  }
  function typeRoaster(id: string, text: string) {
    patch(id, { roaster: text }); // bags and matches follow this
    patch(id, roasterChoice(byId.get(id)!, text, matches.get(id)!, choices));
    choices = reconcile(bags, matches, choices); // the other rows its roaster changed
  }
  function setAll(on: boolean) {
    const r = selectAll(bags, matches, choices, visible, on);
    choices = r.choices;
    skipped = r.skipped;
  }

  // The toasts' Undo can run after the person has left, so these posts name the page.
  const actions = `${page.data.home}/account/bean-conqueror/review?/`;

  // A failure reloads too: the bag it names may be gone by now. The choices stay.
  let busy = $state(false);
  let submitError = $state<string | null>(null);

  async function undo(id: number) {
    await postAction(`${actions}undoBatch`, { id }, async (out) => {
      await refreshTracked();
      const kept = keptText(out as { removed: number; unlinked: number; kept: number });
      if (kept) showToast(kept);
    });
  }
  async function undoLast(id: number) {
    try {
      await undo(id);
      showToast('Undone.');
    } catch {
      showToast('Could not undo that.');
    }
  }

  const nameOf = (id: string) => data.bags.find((b) => b.id === id)?.name;
  async function dismiss(id: string) {
    const name = nameOf(id);
    try {
      await postAction(`${actions}dismissBeanConqueror`, { id });
      showToast(`Dismissed "${name}".`, { undo: () => postAction(`${actions}undismissBeanConqueror`, { id }) });
    } catch {
      showToast('Could not dismiss that.');
    }
  }

  // The full form, for someone who wants to edit before creating. Filled when asked for, to keep the page load light.
  let createId = $state<string | null>(null);
  let prefill = $state.raw<Partial<CoffeeRow>>({});
  const createBag = $derived(createId === null ? undefined : byId.get(createId));
  // `form` as it was when the modal opened: an error from another bag's try isn't this one's.
  let staleForm = $state.raw<unknown>(null);
  async function openCreate(id: string) {
    const c = choices.get(id)!;
    try {
      await postAction(`${actions}bagPrefill`, { id, stage: c.stage, roaster: c.roaster, gift: c.gift ? '1' : '' }, (out) => {
        prefill = out!.prefill as Partial<CoffeeRow>;
        staleForm = form;
        createId = id;
      });
    } catch {
      showToast('Could not open that bag.');
    }
  }
  let addedSlug = $state<string | null>(null);
  let addedId = $state<number | null>(null);
  const undoAdded = $derived(addedId ? async () => {
    try {
      await commitChanges(home, [{ id: addedId!, statusAction: 'delete' }]);
      await refreshTracked();
      showToast('Undone.');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not undo that.');
    }
  } : undefined);
  async function closeCreate() {
    addedSlug = form && 'slug' in form ? String(form.slug) : null;
    addedId = form && 'id' in form && typeof form.id === 'number' && form.id > 0 ? form.id : null;
    createId = null;
    await refreshTracked();
  }

  const summary = $derived(
    data.lastImport
      // What was imported; the list below says what is still waiting.
      ? importSummary({ ...data.lastImport.changes, untracked: { ...data.lastImport.changes.untracked, total: 0 } })
      : null
  );
</script>

<svelte:head>
  <title>Bean Tracker - Review your beans</title>
</svelte:head>

<h1>Review your beans</h1>

{#if data.lastImport && summary}
  <p class="text-muted">
    Last import, <Stamp iso={new Date(data.lastImport.at).toISOString()} minute />: {[summary.headline, ...summary.lines].filter(Boolean).join(' · ')}
  </p>
{/if}
{#if data.lastBatch}
  <p class="last">
    <span>Last created: {lastBatchText(data.lastBatch.created, data.lastBatch.linked)} · <Stamp iso={new Date(data.lastBatch.at).toISOString()} minute /></span>
    <button class="button button-secondary" type="button" onclick={() => undoLast(data.lastBatch!.id)}>Undo</button>
  </p>
{/if}

{#if data.bags.length}
  <p class="found" aria-live="polite">
    <strong>{data.bags.length} {data.bags.length === 1 ? 'bag' : 'bags'} found</strong> · {selected} of {data.bags.length} selected{skipped
      ? ` · ${skipped} ${skipped === 1 ? 'needs' : 'need'} a look`
      : ''}
  </p>
  <div class="tools">
    <div class="pair" data-button-row>
      <button class="button button-secondary" type="button" onclick={() => setAll(true)}>Select all</button>
      <button class="button button-secondary" type="button" onclick={() => setAll(false)}>Deselect all</button>
    </div>
    <input class="search-input" type="search" placeholder="Search name, roaster or origin" aria-label="Search bags" autocomplete="off" bind:value={q} oninput={search} />
  </div>

  <datalist id="review-roasters">
    {#each knownRoasters as name (name)}<option value={name}></option>{/each}
  </datalist>

  {#each groups as g (g.id)}
    {@const shown = g.bags.filter((b) => visible.has(b.id)).length}
    <section class="group" hidden={!shown}>
      <HeadingAnchor id={g.id}>{g.title} ({shown})</HeadingAnchor>
      <ul class="card bags">
        {#each g.bags as bag (bag.id)}
          {@const choice = choices.get(bag.id)}
          {#if choice}
            <BagRow
              {bag}
              roaster={byId.get(bag.id)!.roaster}
              match={matches.get(bag.id)!}
              {choice}
              conflict={clashes.has(bag.id)}
              needsRoaster={roasterless.has(bag.id)}
              hidden={!visible.has(bag.id)}
              {coffees}
              linkable={data.linkableCoffees}
              onpatch={patch}
              onroaster={typeRoaster}
              oncreate={openCreate}
              ondismiss={dismiss}
            />
          {/if}
        {/each}
      </ul>
    </section>
  {/each}
  {#if !visible.size}<p class="text-muted">No bags match your search.</p>{/if}

  <form
    class="submit"
    method="POST"
    action="?/createBags"
    use:enhance={({ formData }) => {
      formData.set('rows', JSON.stringify(toRows(choices)));
      busy = true;
      submitError = null;
      return async ({ result }) => {
        const out = result.type === 'success' ? (result.data as { batchId: number; created: number; linked: number }) : null;
        if (!out) submitError = result.type === 'failure' ? String(result.data?.error) : 'Could not create those coffees.';
        skipped = 0;
        await refreshTracked();
        busy = false;
        if (out) showToast(`${createdText(out.created, out.linked)}.`, { undo: () => undo(out.batchId) });
      };
    }}
  >
    {#if submitError}<p class="problem" role="alert"><CoffeeName text={submitError} /></p>{/if}
    {#if blocked !== undefined}
      <p class="problem">
        {clashes.size ? 'Two selected bags link to the same coffee.' : 'A selected bag needs a roaster.'}
        <button class="button button-ghost" type="button" onclick={() => { q = ''; search(); requestAnimationFrame(() => document.getElementById(`bag-${blocked}`)?.scrollIntoView({ block: 'center' })); }}>Show it</button>
      </p>
    {/if}
    <div class="save-island">
      <button class="button" type="submit" disabled={busy || !selected || blocked !== undefined}>{submitLabel(choices)}</button>
      {#if data.next}<a class="button button-secondary" href={data.next.url}>{data.next.last ? 'Finish' : 'Next'}</a>{/if}
    </div>
  </form>
{:else}
  <p>No bags are waiting. Every imported bag has a coffee or was dismissed.</p>
  <p class="done" data-button-row>
    {#if data.next}<a class="button" href={data.next.url}>{data.next.last ? 'Finish' : 'Next'}</a>{/if}
    <a class="button button-secondary" href="{home}/coffees">Coffees</a>
    <a class="button button-secondary" href="{home}/stats">Stats</a>
  </p>
{/if}

<AddedToast bind:slug={addedSlug} undo={undoAdded} />

{#if createBag}
  <div class="modal-backdrop">
    <div class="modal">
      <h2>Create coffee from <CoffeeName name={createBag.name} /></h2>
      <CoffeeForm
        {prefill}
        roastLevels={data.roastLevels}
        roasters={data.roasters}
        roasterImages={data.roasterImages}
        origins={data.origins}
        processingMethods={data.processingMethods}
        restHistory={data.restHistory}
        subscriptions={data.subscriptions}
        formError={form !== staleForm && form && 'error' in form && form.error ? String(form.error) : null}
        beanConquerorId={createBag.id}
        stage={choices.get(createBag.id)?.stage}
        oncancel={() => (createId = null)}
        onsuccess={closeCreate}
      />
    </div>
  </div>
{/if}

<style>
  .last { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
  .last .button { margin: 0; min-height: 44px; }
  .tools { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
  .pair { display: flex; gap: var(--space-2); }
  .pair .button { margin: 0; min-height: 44px; }
  .search-input { flex: 1 1 16rem; min-width: 0; margin: 0; }
  @media (max-width: 640px) {
    .pair { flex: 1 1 100%; }
    .pair .button { flex: 1; }
  }
  .group { container-type: inline-size; margin-top: var(--space-6); }
  .bags { list-style: none; margin: 0; padding: 0 var(--space-3); }
  /* Sticky like the site's Save all island, so the button stays on screen however long the list is. */
  .submit { position: sticky; z-index: 40; bottom: calc(var(--bar-h, env(safe-area-inset-bottom, 0px)) + var(--space-3)); margin-top: var(--space-5); text-align: center; pointer-events: none; }
  .submit > * { pointer-events: auto; }
  .submit .save-island { margin-top: 0; }
  .problem { width: fit-content; max-width: 100%; margin: 0 auto var(--space-2); padding: var(--space-2) var(--space-4); border-radius: var(--radius); background: color-mix(in srgb, var(--color-urgent) 12%, var(--color-surface)); border: 1px solid var(--color-urgent); box-shadow: var(--shadow-hover); overflow-wrap: anywhere; }
  .done { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .done .button { margin: 0; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; }
  @media (max-width: 640px) {
    .done .button { flex: 1; }
  }
</style>
