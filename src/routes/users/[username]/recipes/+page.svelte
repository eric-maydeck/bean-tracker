<script lang="ts">
  import { R, at, linkable } from '#lib/paths.ts';
  import { formatDate } from '#lib/formatDate.ts';
  import { enhance } from '$app/forms';
  import { showToast } from '#lib/toast.svelte.ts';
  import { postAction } from '#lib/postAction.ts';
  import type { SubmitFunction } from '$app/forms';
  import { page } from '$app/state';
  import PreviewMeta from '#lib/components/PreviewMeta.svelte';
  import { recipePreview, recipesPreview } from '#lib/linkPreview.ts';
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { recipeFollow } from '#lib/recipeNav.ts';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import PourTimeline from '#lib/components/PourTimeline.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import CopyLinkButton from '#lib/components/CopyLinkButton.svelte';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import RecipeEditor from './RecipeEditor.svelte';
  import CopyDialog from '#lib/components/CopyDialog.svelte';
  import { showCopyButton } from '#lib/copyToAccount.ts';
  import { fmtRange } from '#lib/recipes.ts';
  import { stepsText } from '#lib/recipeSteps.ts';
  import { formatGrams } from '#lib/grams.ts';
  import { averageText, bqRatingText } from '#lib/rating.ts';
  import { sortDirLabel, sortDirTip } from '#lib/sortDirLabels.ts';
  import { labelTip } from '#lib/components/labelTip.ts';
  import { recipesParams, BN_SORTS, BN_DEFAULT_DIR, type BnSort, type RecipesItem, type RecipesView } from '#lib/recipesView.ts';
  import { writeUrlParams, refreshTracked } from '#lib/urlState.ts';
  import { coffeeToast, commitChanges, restoreStates, type States } from '#lib/coffeeToast.ts';
  import type { Timeline } from '#lib/pours.ts';
  const home = $derived(page.data.home);
  let { data, form } = $props();
  const canEdit = $derived(!!page.data.canEdit);
  // The legend lists the bloom colors and the steady-rate fill only when a chart on the page draws them.
  const timelines = $derived([...data.recipes.map((r: { timeline: Timeline }) => r.timeline), ...(data.brews ?? []).map((b: { timeline: Timeline | null }) => b.timeline)].filter((t): t is Timeline => !!t));
  const bloomBands = $derived([0, 1, 2].filter((n) => timelines.some((t) => t.windows?.some((w) => Math.min(w.bloom, 2) === n))));
  const anyMedium = $derived(timelines.some((t) => t.pours.some((p) => p.kind === 'medium')));
  // /recipes/<slug>: that recipe scrolls into view (below the sticky bars) and flashes once.
  const focus = $derived(data.focusId == null ? null : data.recipes.find((r: { recipe: { id: number } }) => r.recipe.id === data.focusId) ?? null);
  let flashId = $state<number | null>(null);
  $effect(() => {
    const id = data.focusId;
    if (id == null) return;
    let t: ReturnType<typeof setTimeout>;
    void tick().then(() => {
      document.getElementById(`recipe-${id}`)?.scrollIntoView({ block: 'start' });
      flashId = id;
      t = setTimeout(() => (flashId = null), 1800);
    });
    return () => clearTimeout(t);
  });

  // Closing the editor (Save or Cancel) shifts the page up: put the edited card back at the top, below the sticky bars (scroll-padding).
  function closeEditor() {
    const card = document.querySelector('li.item:has(form.editor)');
    editing = null;
    void tick().then(() => card?.scrollIntoView({ block: 'start' }));
  }
  // Inline editor state: never in the URL.
  let naming = $state<string | null>(null);
  let deleting = $state<number | null>(null);
  let editing = $state<string | null>(null); // 'r<id>' or 's<structure key>'
  // Hide / Show again: a toast naming the structure, with Undo the opposite action on the same key.
  const toggling = (action: 'dismiss' | 'undismiss', say: (what: string) => string, what: string): SubmitFunction => ({ formData }) => {
    const key = String(formData.get('key'));
    return async ({ result, update }) => {
      await update({ navigate: false });
      if (result.type === 'success') showToast(say(what), { undo: () => postAction(`?/${action === 'dismiss' ? 'undismiss' : 'dismiss'}`, { key }) });
    };
  };
  const formError = $derived(form && 'error' in form && form.error ? String(form.error) : undefined);

  // Words in your notes: edited rows are local until Save (never in the URL).
  let words = $state(data.noteWords.map((w: { word: string; agitation: string }) => ({ ...w })));
  const wordsEdited = $derived(JSON.stringify(words) !== JSON.stringify(data.noteWords));
  const resetWords = () => (words = data.noteWords.map((w: { word: string; agitation: string }) => ({ ...w })));
  const noteWordsError = $derived(form && 'noteWordsError' in form && form.noteWordsError ? String(form.noteWordsError) : undefined);

  const lowTip = { title: 'Water low', lines: ['Start this pour when the water is low, close to the bed.'] };
  // Brew ratings, shown on the chosen brew scale (#335).
  const brewMax = $derived(page.data.ratingShown.brew.max);
  const avg = (r: number | null) => (r == null ? 'no ratings' : `avg ${averageText(r, brewMax)}`);
  // The link that opens an item's brews, or closes them when it is already open.
  const brewsHref = (item: RecipesItem) => {
    const cur = data.view.brews;
    const open = cur && ('recipe' in item ? 'recipe' in cur && cur.recipe === item.recipe : 'key' in cur && cur.key === item.key);
    const q = recipesParams({ ...data.view, brews: open ? undefined : item, order: open ? undefined : data.view.order }).toString();
    return q ? `?${q}` : '?';
  };
  const isOpen = (item: RecipesItem) => {
    const cur = data.view.brews;
    return !!cur && ('recipe' in item ? 'recipe' in cur && cur.recipe === item.recipe : 'key' in cur && cur.key === item.key);
  };
  const orderHref = (order?: 'top') => `?${recipesParams({ ...data.view, order })}`;
  // Brew now: the picker is the URL's ?brewnow=<slug> (relative, so /recipes/<slug> keeps its path); closing keeps the other params.
  const brewNowHref = (slug?: string) => `?${recipesParams({ ...data.view, brewnow: slug })}`;
  let pickerEl = $state<HTMLElement | null>(null);
  $effect(() => {
    if (!pickerEl) return;
    const opener = document.activeElement as HTMLElement | null;
    pickerEl.focus(); // the dialog, never a field
    return () => { if (opener?.isConnected) opener.focus(); };
  });
  // The picker's search / sort: local while typing (mirrored into the URL without a navigation), reseeded from the URL after any load.
  const BN_LABELS: Record<BnSort, string> = { urgency: 'Urgency', brews: 'Brews', rating: 'Average rating', name: 'Name', roaster: 'Roaster', grams: 'Grams left' };
  type Bn = Pick<RecipesView, 'bnq' | 'bnsort' | 'bndir'>; // only what the user set; defaults stay out of the URL
  let bnLocal = $state<Bn | null>(null);
  $effect(() => { void data.view; bnLocal = null; });
  const bnExplicit = $derived<Bn>(bnLocal ?? { bnq: data.view.bnq, bnsort: data.view.bnsort, bndir: data.view.bndir });
  const bnView = $derived({ q: bnExplicit.bnq ?? '', sort: bnExplicit.bnsort ?? 'urgency', dir: bnExplicit.bndir ?? BN_DEFAULT_DIR[bnExplicit.bnsort ?? 'urgency'] });
  const bnSet = (patch: Bn) => {
    bnLocal = { ...bnExplicit, ...patch };
    writeUrlParams(recipesParams({ ...data.view, ...bnLocal }));
  };
  const bnBacklog = $derived(data.view.bnstatus === 'backlog');
  const bnShow = (backlog: boolean) => goto(`?${recipesParams({ ...data.view, ...bnExplicit, bnstatus: backlog ? 'backlog' : undefined })}`, { replace: true, reset: false });
  type PickCoffee = { id: number; slug: string; name: string; roaster: string; status: string; brews: number; avg: number | null; gramsLeft: number | null; urgency: number | null };
  const bnKey = (c: PickCoffee, k: BnSort): string | number => k === 'urgency' ? c.urgency ?? -Infinity : k === 'brews' ? c.brews : k === 'rating' ? c.avg ?? -1 : k === 'grams' ? c.gramsLeft ?? -1 : k === 'name' ? c.name.toLowerCase() : c.roaster.toLowerCase();
  const bnShown = $derived.by(() => {
    const q = bnView.q.trim().toLowerCase(), sign = bnView.dir === 'asc' ? 1 : -1;
    return (data.brewNow?.coffees ?? [])
      .filter((c: PickCoffee) => !q || `${c.name} ${c.roaster}`.toLowerCase().includes(q))
      .sort((a: PickCoffee, b: PickCoffee) => { const x = bnKey(a, bnView.sort), y = bnKey(b, bnView.sort); return (x < y ? -1 : x > y ? 1 : 0) * sign || a.name.localeCompare(b.name); });
  });
  // Picking a backlog coffee asks to open it first (admin only: the open action is theirs; others just follow the link), via the site's batch action + Undo toast.
  let searchEl = $state<HTMLInputElement | null>(null);
  let ask = $state<{ c: PickCoffee; opener: HTMLElement } | null>(null), askEl = $state<HTMLElement | null>(null), askError = $state(''), asking = $state(false);
  $effect(() => { if (askEl) askEl.focus(); });
  const cancelAsk = () => { const o = ask?.opener; ask = null; askError = ''; o?.focus(); };
  async function openAndBrew() {
    if (!ask || asking) return;
    const { c } = ask, changes = [{ id: c.id, statusAction: 'open' }];
    asking = true; askError = '';
    let states: States;
    try { states = await commitChanges(home, changes); } catch (e) { askError = e instanceof Error ? e.message : 'Could not open that coffee.'; asking = false; return; }
    showToast(coffeeToast(changes, () => c.name) ?? '', { undo: async () => { await restoreStates(home, states); await refreshTracked(); } });
    const slug = data.brewNow?.slug;
    ask = null; asking = false;
    await goto(`${home}/coffees/${c.slug}/brew?recipe=${slug}`);
  }
  const closePicker = () => document.getElementById('picker-close')?.click(); // the Close link keeps the scroll position
  const n = (c: number, one: string, many: string) => `${c} ${c === 1 ? one : many}`;
</script>

<svelte:head>
  <title>Bean Tracker - {focus ? focus.recipe.name : 'Recipes'}</title>
</svelte:head>
<PreviewMeta preview={focus ? recipePreview({ timeline: focus.timeline, name: focus.recipe.name, description: focus.description, steps: stepsText(focus.recipe.def), tempNotes: focus.tempNotes, n: focus.n, avgRating: focus.avgRating, brewTime: focus.brewTime ? fmtRange(focus.brewTime) : null }, brewMax) : recipesPreview(data.recipes.map((r: { recipe: { name: string } }) => r.recipe.name))} />

<div class="recipes">
<h1>Recipes</h1>
{#if canEdit}<p><a class="button button-ghost" href="{home}/account">Account</a></p>{/if}

<p class="text-muted">
  Read from {data.totals.read} brews with flow data · {data.totals.lowConfidence} low confidence · {data.totals.notesOnly} with
  notes only
</p>

<ul class="legend" aria-label="Timeline legend">
  <li><span class="swatch bloom"></span>Bloom</li>
  <li><span class="swatch fast"></span>Fast pour (likely high agitation)</li>
  <li><span class="swatch slow"></span>Slow pour (likely low agitation)</li>
  <li><span class="swatch swirl"></span>Swirl or shake</li>
  {#each bloomBands as n (n)}
    <li><span class="swatch band b{n}"></span>{['First', 'Second', 'Third'][n]} bloom</li>
  {/each}
  {#if anyMedium}<li><span class="swatch medium"></span>Pour at a steady rate (flow-controlling dripper)</li>{/if}
</ul>

{#snippet brewList()}
  {#if data.brews}
    <div class="order" data-button-row>
      <a class="button {data.view.order ? 'button-secondary' : ''}" href={orderHref()} aria-current={data.view.order ? undefined : 'true'} data-sveltekit-reset="false">Latest</a>
      <a class="button {data.view.order ? '' : 'button-secondary'}" href={orderHref('top')} aria-current={data.view.order ? 'true' : undefined} data-sveltekit-reset="false">Top rated</a>
    </div>
    {#if data.brewsTotal > data.brews.length}<p class="text-muted">Showing {data.brews.length} of {data.brewsTotal}.</p>{/if}
    <ul class="brew-rows">
      {#each data.brews as b, i (i)}
        <li class="brew-row">
          <div class="brew-head">
            <span>{formatDate(b.date)}</span>
            <span class="brew-coffee">
              {#if b.slug && linkable(page.data.visible, R.coffees)}<a href="{home}/coffees/{b.slug}"><CoffeeName name={b.coffeeName} /></a>{:else}<CoffeeName name={b.coffeeName} />{/if}
            </span>
            <span>{b.rating ? bqRatingText(b.rating, brewMax) : 'unrated'}</span>
            {#if b.dripper}<span class="text-muted">{b.dripper}</span>{/if}
            {#if b.lowConfidence}<span class="badge badge-warm">low confidence</span>{/if}
          </div>
          {#if b.timeline}<PourTimeline timeline={b.timeline} label={b.description} compact />{/if}
          {#if b.label}<div>{b.label}</div>{/if}
          <div class="text-muted">{b.gear ? `${b.description} · ${b.gear}` : b.description}</div>
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#if form && 'error' in form && form.error && naming === null && editing === null}
  <p class="badge badge-urgent" role="alert">{form.error}</p>
{/if}

{#if form && 'now' in form && form.now}
  <p role="status">
    <strong>
      {#if form.now.length}
        {form.now.map((m: { name: string; count: number }) => `${n(m.count, 'brew', 'brews')} now ${m.count === 1 ? 'matches' : 'match'} ${m.name}`).join(', ')}
      {:else}
        Back in found structures.
      {/if}
    </strong>
  </p>
{/if}

{#if data.view.view === 'hidden'}
  <section class="chart-panel">
    <HeadingAnchor id="hidden-structures">Hidden structures</HeadingAnchor>
    <p><a class="button button-ghost" href="?">Back to recipes</a></p>
    {#if data.hidden?.length}
      <ul class="items">
        {#each data.hidden as h (h.key)}
          <li class="item">
            <div>{h.description}</div>
            <div class="text-muted">
              {n(h.count, 'brew', 'brews')}{#if h.matchedBy.length} · Now matched by {h.matchedBy.length === 1 ? h.matchedBy[0].name : h.matchedBy.map((m: { name: string; count: number }) => `${m.name} (${m.count})`).join(', ')}{/if}
            </div>
            <form method="POST" action="?/undismiss" use:enhance={toggling('undismiss', (w) => `Unhid "${w}".`, h.description)} data-button-row class="row-actions">
              <input type="hidden" name="key" value={h.key} />
              <button class="button button-secondary" type="submit">Show again</button>
            </form>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="text-muted">Nothing hidden.</p>
    {/if}
  </section>
{:else}
  <section class="chart-panel">
    <HeadingAnchor id="your-recipes">Your recipes</HeadingAnchor>
    {#if data.recipes.length}
      <ul class="items">
        {#each data.recipes as r (r.recipe.id)}
          <li class="item" class:open={isOpen({ recipe: r.recipe.id })} class:flash={flashId === r.recipe.id} id="recipe-{r.recipe.id}">
            <h3 aria-labelledby="recipe-{r.recipe.id}-name" data-row-scope><a id="recipe-{r.recipe.id}-name" class="recipe-link" href="{home}/recipes/{r.slug}" data-sveltekit-preload-data="false" data-sveltekit-reset="false">{r.recipe.name}</a><CopyLinkButton /></h3>
            <PourTimeline timeline={r.timeline} label={r.description} />
            <div>{r.description}{#if r.gearHidden}{' · '}<span class="text-muted nowrap">Gear is private</span>{/if}</div>
            <ol class="steps" aria-label="Steps">
              {#each r.steps as st}
                <li>
                  {#if st.alt}<span class="step-time low" tabindex="0" use:labelTip={st.alt}>{st.time}</span>{:else if st.low}<span class="step-time low" tabindex="0" use:labelTip={lowTip}>{st.time}</span>{:else}<span class="step-time">{st.time}</span>{/if}
                  <span>{st.text}</span>
                </li>
              {/each}
            </ol>
            {#if r.tempNotes}<div>{r.tempNotes}</div>{/if}
            {#if r.flowNote}<div class="text-muted" data-testid="flow-note">{r.flowNote}</div>{/if}
            {#if r.brewTime}<div class="text-muted"><span class="brew-time" tabindex="0" use:labelTip={`Middle 50% of ${r.brewTime.n} timed brews.`}>Most brews took {fmtRange(r.brewTime)}</span></div>{/if}
            <div class="text-muted">
              {r.counts.logged} from notes · {r.counts.match} look like it · {r.counts.modified} modified · {avg(r.avgRating)}
            </div>
            <div class="row-actions" data-button-row>
              <a class="button" class:button-secondary={!isOpen({ recipe: r.recipe.id })} href={brewsHref({ recipe: r.recipe.id })} aria-expanded={isOpen({ recipe: r.recipe.id })} data-sveltekit-reset="false">{isOpen({ recipe: r.recipe.id }) ? 'Hide brews' : 'See brews'}</a>
              {#if linkable(page.data.visible, R.coffees)}<a class="button button-secondary" href={brewNowHref(r.slug)} data-sveltekit-replacestate data-sveltekit-reset="false">Brew now</a>{/if}
              {#if showCopyButton(page.data)}
                <CopyDialog label="Copy to my account" done="Copied to your recipes" body={() => ({ kind: 'recipe', from: page.params.username, slug: r.slug })} />
              {/if}
              {#if canEdit}
                <button class="button button-secondary" type="button" onclick={() => (editing = 'r' + r.recipe.id)}>Edit</button>
                <button class="button button-danger button-ghost" type="button" onclick={() => (deleting = r.recipe.id)}>Delete</button>
              {/if}
            </div>
            {#if editing === 'r' + r.recipe.id}
              <RecipeEditor name={r.recipe.name} tags={r.recipe.tags} def={r.recipe.def} id={r.recipe.id} drippers={data.drippers} locked={data.locked} error={formError} focusId={data.focusId} ondone={closeEditor} />
            {/if}
            {#if deleting === r.recipe.id}
              <form method="POST" action="?/deleteRecipe" use:enhance={() => async ({ result, update }) => { deleting = null; if (result.type === 'success') showToast(`Recipe "${r.recipe.name}" deleted.`); const to = recipeFollow(result, data.focusId); if (to) await goto(at(home, to), { refreshAll: true }); else await update({ navigate: false }); }} class="panel">
                <p>Delete {r.recipe.name}? Its brews stay; they just lose the label.</p>
                <input type="hidden" name="id" value={r.recipe.id} />
                <div class="row-actions" data-button-row>
                  <button class="button button-danger" type="submit">Delete</button>
                  <button class="button button-ghost" type="button" onclick={() => (deleting = null)}>Cancel</button>
                </div>
              </form>
            {/if}
            {#if isOpen({ recipe: r.recipe.id })}{@render brewList()}{/if}
          </li>
        {/each}
      </ul>
    {:else}
      <p class="text-muted">{canEdit ? 'No saved recipes yet. Name one from the structures below.' : 'No saved recipes yet.'}</p>
    {/if}
  </section>

  {#if canEdit}
  <section class="chart-panel">
    <HeadingAnchor id="found-in-your-brews">Found in your brews</HeadingAnchor>
    {#if data.unlisted}
      <ul class="items">
        <li class="item open">
          <div>{data.unlisted.description}</div>
          <div class="text-muted">{n(data.unlisted.count, 'brew', 'brews')}</div>
          <div class="row-actions" data-button-row>
            <a class="button button-secondary" href={brewsHref({ key: data.unlisted.key })} data-sveltekit-reset="false">Close</a>
          </div>
          {@render brewList()}
        </li>
      </ul>
    {/if}
    {#if data.groups.length}
      <ul class="items">
        {#each data.groups as g (g.key)}
          <li class="item" class:open={isOpen({ key: g.key })}>
            <PourTimeline timeline={g.timeline} label={g.description} />
            <div>{g.description}</div>
            <div class="text-muted">{g.count} brews · {avg(g.avgRating)}</div>
            {#if g.tagged > 0}
              <div class="text-muted">{g.tagged} tagged in notes{g.suggestedName ? ` (mostly ${g.suggestedName})` : ''}</div>
            {/if}
            {#if g.suggestedPhrase}<div class="text-muted">“{g.suggestedPhrase}”</div>{/if}
            {#if g.common.length}<div class="text-muted">Mostly {g.common.join(' · ')}</div>{/if}
            <div class="row-actions" data-button-row>
              <button class="button" type="button" onclick={() => (naming = g.key)}>Name &amp; save</button>
              <a class="button button-secondary" href={brewsHref({ key: g.key })} data-sveltekit-reset="false">See brews</a>
              <button class="button button-secondary" type="button" onclick={() => (editing = 's' + g.key)}>Edit</button>
              <form method="POST" action="?/dismiss" use:enhance={toggling('dismiss', (w) => `Hid "${w}".`, g.description)} class="inline">
                <input type="hidden" name="key" value={g.key} />
                <button class="button button-ghost" type="submit">Not a recipe</button>
              </form>
            </div>
            {#if editing === 's' + g.key}
              <RecipeEditor name={g.suggestedName ?? ''} tags={g.suggestedPhrase ? [g.suggestedPhrase] : []} def={g.draft} drippers={data.drippers} locked={data.locked} error={formError} ondone={closeEditor} />
            {/if}
            {#if naming === g.key}
              <form
                method="POST"
                action="?/saveRecipe"
                class="panel"
                use:enhance={({ formData }) => async ({ result, update }) => {
                  if (result.type === 'success') {
                    naming = null;
                    const id = (result.data as { saved: number }).saved;
                    showToast(`Recipe "${formData.get('name')}" saved.`, { undo: () => postAction('?/deleteRecipe', { id }) });
                  }
                  const to = recipeFollow(result, data.focusId);
                  if (to) { await goto(at(home, to), { refreshAll: true }); return; }
                  await update({ navigate: false });
                }}
              >
                <input type="hidden" name="definition" value={JSON.stringify(g.draft)} />
                <label>Name <input name="name" value={g.suggestedName ?? ''} maxlength="40" required /></label>
                <label>Note tags <input name="tags" value={g.suggestedPhrase ?? ''} /></label>
                {#if form && 'error' in form && form.error}<p class="badge badge-urgent" role="alert">{form.error}</p>{/if}
                <div class="form-actions" data-button-row>
                  <button class="button" type="submit">Save</button>
                  <button class="button button-ghost" type="button" onclick={() => (naming = null)}>Cancel</button>
                </div>
              </form>
            {/if}
            {#if isOpen({ key: g.key })}{@render brewList()}{/if}
          </li>
        {/each}
      </ul>
    {:else}
      <p class="text-muted">No repeated structures yet: brews with flow data show up here once {data.minGroup} share a structure.<br /><a href="/help/how-upload-flow">How to upload flow data</a></p>
    {/if}
    {#if data.smallGroups > 0}
      <p class="text-muted">{n(data.smallGroups, 'other structure', 'other structures')} with fewer than {data.minGroup} brews</p>
    {/if}
    {#if data.hiddenCount > 0}
      <p><a href="?view=hidden">Hidden ({data.hiddenCount})</a></p>
    {/if}
  </section>

  {/if}
  {#if canEdit}
  <section class="chart-panel">
    <HeadingAnchor id="words-in-your-notes">Words in your notes</HeadingAnchor>
    <p class="text-muted">A brew whose note contains one of these as a word gets that agitation, unless its recipe sets one.</p>
    <form method="POST" action="?/saveNoteWords" use:enhance={() => {
      const before = { word: data.noteWords.map((w: { word: string }) => w.word), agitation: data.noteWords.map((w: { agitation: string }) => w.agitation) };
      return async ({ result, update }) => {
        await update({ reset: false, navigate: false });
        if (result.type !== 'success') return;
        resetWords();
        showToast('Note words saved.', { undo: () => postAction('?/saveNoteWords', before) });
      };
    }} class="panel">
      {#if words.length}
        {#each words as w, i (i)}
          <div class="word-row">
            <div class="form-field group-field grow"><input name="word" aria-label="Word or phrase" bind:value={w.word} maxlength="40" /></div>
            <div class="form-field group-field">
              <select name="agitation" aria-label="Agitation" bind:value={w.agitation}>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
            <button class="icon-button" type="button" aria-label="Remove" onclick={() => words.splice(i, 1)}><Icon name="x" /></button>
          </div>
        {/each}
      {:else}
        <p class="text-muted">No words yet.</p>
      {/if}
      <div><button class="button button-ghost" type="button" onclick={() => words.push({ word: '', agitation: 'high' })}>Add word</button></div>
      {#if noteWordsError}<p class="badge badge-urgent" role="alert">{noteWordsError}</p>{/if}
      <div class="form-actions" data-button-row>
        <button class="button" type="submit">Save</button>
        {#if wordsEdited}<button class="button button-ghost" type="button" onclick={resetWords}>Cancel</button>{/if}
      </div>
    </form>
  </section>
  {/if}
{/if}
</div>

<svelte:window onkeydown={(e) => { if (!data.brewNow || e.key !== 'Escape' || e.defaultPrevented || document.querySelector(':popover-open')) return; if (ask) cancelAsk(); else closePicker(); }} />
{#if data.brewNow}
  {@const bn = data.brewNow}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="modal-backdrop" onclick={(e) => { if (e.target === e.currentTarget) closePicker(); }}>
    <div class="modal picker" role="dialog" aria-modal="true" aria-labelledby="picker-title" tabindex="-1" bind:this={pickerEl}>
      <div class="picker-head">
        <h2 id="picker-title">Brew with {bn.name}: Select a coffee</h2>
        <a id="picker-close" class="button button-secondary" href={brewNowHref()} data-sveltekit-replacestate data-sveltekit-reset="false">Close</a>
      </div>
      <PourTimeline timeline={bn.timeline} label={bn.description} />
      <p class="text-muted">{bn.description}{#if bn.gearHidden}{' · '}<span class="nowrap">Gear is private</span>{/if}</p>
      <div class="tab-group" role="group" aria-label="Show coffees">
        <button type="button" aria-pressed={!bnBacklog} onclick={() => bnShow(false)}>Open</button>
        <button type="button" aria-pressed={bnBacklog} onclick={() => bnShow(true)}>Backlog</button>
      </div>
      <div class="search-row picker-controls">
        <div class="picker-search">
          <input class="search-input" type="text" role="searchbox" aria-label="Search coffees" placeholder="Search coffee or roaster…" value={bnView.q} bind:this={searchEl} oninput={(e) => bnSet({ bnq: e.currentTarget.value })} />
          {#if bnView.q}<button type="button" class="picker-clear" aria-label="Clear search" onclick={() => { bnSet({ bnq: '' }); searchEl?.focus(); }}><Icon name="x" /></button>{/if}
        </div>
        <div class="form-field group-field sort-field">
          <label for="picker-sort">Sort by</label>
          <div class="sort-controls">
            <select id="picker-sort" class="ctl-select" value={bnView.sort} onchange={(e) => bnSet({ bnsort: e.currentTarget.value as BnSort, bndir: undefined })}>
              {#each BN_SORTS as k (k)}<option value={k}>{BN_LABELS[k]}</option>{/each}
            </select>
            <button type="button" class="icon-button sort-dir" aria-label={sortDirLabel(bnView.dir)}
              use:labelTip={sortDirTip(bnView.dir)}
              onclick={() => bnSet({ bndir: bnView.dir === 'asc' ? 'desc' : 'asc' })}>
              <Icon name={bnView.dir === 'asc' ? 'sort-ascending' : 'sort-descending'} />
            </button>
          </div>
        </div>
      </div>
      {#if bnShown.length}
        <ul class="picks">
          {#each bnShown as c (c.slug)}
            <li>
              <a class="pick" class:untried={!c.brews} href="{home}/coffees/{c.slug}/brew?recipe={bn.slug}"
                onclick={(e) => { if (c.status === 'backlog' && canEdit && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); ask = { c, opener: e.currentTarget }; } }}>
                {#if c.image}<img class="card-thumb" src={c.image.src} alt={c.image.alt} style:background-color={c.image.fill} />{/if}
                <span class="pick-name" title={c.name}><CoffeeName name={c.name} /></span>
                <span class="text-muted pick-line">{c.roaster}</span>
                <span class="pick-meta">
                  <span class="badge" class:badge-warm={c.status === 'open'} class:badge-neutral={c.status !== 'open'}>{c.status === 'open' ? 'Open' : c.status === 'archive' ? 'Archive' : 'Backlog'}</span>
                  {#if c.gramsLeft != null}<span class="text-muted">{formatGrams(c.gramsLeft)} left</span>{/if}
                </span>
                <span class="pick-meta">
                  {#if c.brews}
                    <span>{n(c.brews, 'brew', 'brews')}</span>
                    {#if c.avg != null}<span class="badge badge-neutral">{avg(c.avg)}</span>{/if}
                    {#if c.best}<span class="badge badge-fresh">Best</span>{/if}
                  {:else}
                    <span class="text-muted">Not tried</span>
                  {/if}
                </span>
              </a>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="text-muted">
          {#if bnView.q.trim()}No coffees match "{bnView.q.trim()}".{:else if bnBacklog}No backlog coffees.{:else}No open coffees. <a href="{home}/coffees">Open one on Coffees</a> first.{/if}
        </p>
      {/if}
    </div>
  </div>
{/if}
{#if ask}
  <div class="modal-backdrop">
    <div class="modal bn-confirm" role="dialog" aria-modal="true" aria-labelledby="ask-title" tabindex="-1" bind:this={askEl}>
      <h2 id="ask-title"><span class="line">This coffee isn't open yet.</span> <span class="line">Open it now?</span></h2>
      {#if askError}<p role="alert" class="badge badge-urgent">{askError}</p>{/if}
      <div class="action-buttons">
        <button class="button" type="button" disabled={asking} onclick={openAndBrew}>Open and brew</button>
        <a class="button button-secondary" href="{home}/coffees/{ask.c.slug}/brew?recipe={data.brewNow?.slug}" onclick={() => (ask = null)}>See recipe without opening</a>
        <button class="button button-secondary" type="button" onclick={cancelAsk}>Cancel</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .picker { max-width: 720px; display: grid; gap: var(--space-3); align-content: start; align-self: flex-start; } /* top-anchored: a search or tab that shortens the list must not re-centre the controls */
  .picker:focus { outline: none; }
  .picker h2, .picker p { margin: 0; }
  .picker-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
  .picker-head .button { margin: 0; flex: none; }
  .picker-controls { margin: 0; align-items: center; }
  .picker .tab-group { justify-self: start; }
  /* One height for the search box, the sort dropdown and the direction button (a 44px tap target at every width). */
  .picker-search { position: relative; flex: 1 1 12rem; min-width: 0; }
  @media (max-width: 640px) { .picker-search { flex-basis: 100%; } }
  .picker .search-input, .picker .ctl-select, .picker .sort-dir { box-sizing: border-box; height: 44px; }
  .picker .search-input { padding-top: 0; padding-bottom: 0; padding-right: 44px; }
  .picker .sort-dir { width: 44px; }
  .picker-clear { position: absolute; top: 0; right: 0; width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; background: none; color: var(--color-text-muted); cursor: pointer; }
  .picker-clear :global(svg) { width: 1.1rem; height: 1.1rem; }
  .picker-clear:hover, .picker-clear:focus-visible { color: var(--color-text); }
  .bn-confirm { max-width: 18rem; }
  .bn-confirm :global(.action-buttons) { margin-top: var(--space-5); flex-direction: column; align-items: stretch; } /* three actions: one column, one width */
  .bn-confirm :global(.action-buttons .button) { margin: 0; }
  .bn-confirm .line { display: block; }
  .bn-confirm .line + .line { margin-top: 1.25rem; }
  /* Image-led grid: 2 columns on a phone, 3 at the modal's desktop width; the thumbnail is the global .card-thumb. */
  .picks { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3); grid-template-columns: repeat(2, minmax(0, 1fr)); }
  @media (min-width: 641px) { .picks { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  .pick {
    display: flex; flex-direction: column; gap: var(--space-1); height: 100%; box-sizing: border-box; min-width: 0;
    padding: var(--space-2); border: 1px solid var(--color-border); border-radius: var(--radius); color: inherit; text-decoration: none;
  }
  .pick:hover, .pick:focus-visible { border-color: var(--color-accent); }
  .pick.untried { opacity: 0.75; }
  .pick :global(.card-thumb) { margin-bottom: var(--space-1); }
  .pick-name { font-weight: 600; font-size: 0.9375rem; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .pick-line { font-size: 0.8125rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pick-meta { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); align-items: center; font-size: 0.8125rem; }

  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-4);
    list-style: none;
    padding: 0;
    margin: 0 0 var(--space-4);
    font-size: 0.875rem;
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .swatch {
    width: 14px;
    height: 10px;
    border-radius: 2px;
    background: currentColor;
  }
  .swatch.bloom { background: var(--fill-bloom); }
  .swatch.fast { background: var(--fill-fast); }
  .swatch.slow { background: var(--series-6); }
  .swatch.medium { background: var(--series-5); }
  .swatch.band { opacity: var(--band-opacity); }
  .swatch.b0 { background: var(--band-0); }
  .swatch.b1 { background: var(--band-1); }
  .swatch.b2 { background: var(--band-2); }
  .swatch.swirl {
    width: 0;
    height: 14px;
    border-radius: 0;
    background: none;
    border-left: 3px dashed var(--color-text);
  }
  .order {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin-top: var(--space-2);
  }
  .order .button,
  .row-actions :global(.button),
  .panel .button {
    margin: 0;
  }
  /* Phones: a button row's buttons share its width (ui-rules 17); desktop keeps them their own size. */
  @media (max-width: 640px) {
    .order .button,
    .row-actions :global(.button),
    .panel .button {
      flex: 1 1 auto;
      text-align: center;
    }
  }
  .items,
  .brew-rows {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: var(--space-4);
  }
  .recipes {
    max-width: 720px; /* the repo's width for form-like content (.form-grid, subscriptions' actions) */
  }
  .item {
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }
  .item { scroll-margin-top: var(--space-4); }
  .steps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: max-content 1fr; column-gap: var(--space-3); row-gap: var(--space-1); }
  .steps li { display: contents; }
  .step-time { font-variant-numeric: tabular-nums; color: var(--color-text-muted); }
  .step-time.low { width: fit-content; text-decoration: underline dotted; }
  .brew-time { width: fit-content; } /* the tip anchors to the text, not the card-wide line */
  .item.flash { animation: recipe-flash 1.8s ease-out; }
  @keyframes recipe-flash { from { box-shadow: 0 0 0 3px var(--color-accent); } to { box-shadow: 0 0 0 3px transparent; } }
  @media (prefers-reduced-motion: reduce) { .item.flash { animation: none; outline: 2px solid var(--color-accent); } }
  .item h3 { margin: 0; }
  .recipe-link { color: inherit; text-decoration: none; }
  .row-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    margin-top: auto;
  }
  .row-actions .inline { display: contents; }
  .panel {
    display: grid;
    gap: var(--space-2);
  }
  .word-row {
    display: flex;
    gap: var(--space-2);
    align-items: center;
  }
  /* Phones, portrait and landscape (rule 4) */
  @media (max-width: 640px), (max-height: 450px) {
    .word-row :is(input, select, .icon-button) { min-height: 44px; box-sizing: border-box; }
    .word-row .icon-button { min-width: 44px; }
  }
  .word-row .grow { flex: 1 1 auto; min-width: 0; }
  .word-row input { width: 100%; min-width: 0; box-sizing: border-box; }
  .panel label { display: grid; gap: var(--space-1); }
  .brew-rows { gap: var(--space-3); margin-top: var(--space-2); }
  .brew-row {
    display: grid;
    gap: var(--space-1);
    border-top: 1px solid var(--color-border);
    padding-top: var(--space-2);
    font-size: 0.875rem;
  }
  .brew-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
  }
</style>
