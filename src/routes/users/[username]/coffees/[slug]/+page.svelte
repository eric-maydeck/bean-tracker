<script lang="ts">
  import { COFFEE_ORIGIN_LABELS, type CoffeeOriginField } from '#lib/types.ts';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import Usd from '#lib/components/Usd.svelte';
  import PreviewMeta from '#lib/components/PreviewMeta.svelte';
  import { coffeePreview } from '#lib/linkPreview.ts';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import { untrack, onMount } from 'svelte';
  import { page } from '$app/state';
  import { bqImportRequested, cloneRequested, editRequested } from '#lib/bqImportUrl.ts';
  import { writeUrlParams, refreshTracked } from '#lib/urlState.ts';
  import { coffeeToast, commitChanges, restoreStates, undoable, type States } from '#lib/coffeeToast.ts';
  import { showToast } from '#lib/toast.svelte.ts';
  import { enhance } from '$app/forms';
  import { postAction } from '#lib/postAction.ts';
  import type { SubmitFunction } from '$app/forms';
  import { goto, beforeNavigate, afterNavigate } from '$app/navigation';
  import { browser } from '$app/env';
  import { urgencyColorStyle } from '#lib/urgencyColor.ts';
  import { coffeeImage } from '#lib/coffeeImage.ts';
  import { isFrozen } from '#lib/coffeeFilters.ts';
  import CoffeeEditModal from '#lib/components/CoffeeEditModal.svelte';
  import CoffeeStatusActions from '#lib/components/CoffeeStatusActions.svelte';
  import { originWithFlag } from '#lib/countryFlags.ts';
  import { formatDate } from '#lib/formatDate.ts';
  import Stamp from '#lib/components/Stamp.svelte';
  import { localDate } from '#lib/localDate.ts';
  import {
    stageFieldChange,
    stageStatusAction,
    hasPending,
    mergeStagedCoffee,
    clonePrefill,
    type PendingChange
  } from '#lib/pendingChanges.ts';
  import { SvelteMap } from 'svelte/reactivity';
  import ShareButton from '#lib/components/ShareButton.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import AddedToast from '#lib/components/AddedToast.svelte';
  import type { CoffeeRow } from '#lib/types.ts';
  import { formatBag } from '#lib/grams.ts';
  import SampleNote from '#lib/components/SampleNote.svelte';
  import { deltaInk, likeGap } from '#lib/components/deltaColor.ts';
  import CopyDialog from '#lib/components/CopyDialog.svelte';
  import { showCopyButton } from '#lib/copyToAccount.ts';
  import FavoriteGrind from './FavoriteGrind.svelte';
  import LeavingLink from './LeavingLink.svelte';
  import TextTip from '#lib/components/TextTip.svelte';
  import { DIAL_LABEL, RATINGS_LABEL, insightsParams, type LikeView } from '#lib/insightsUrl.ts';
  const home = $derived(page.data.home);

  let { data, form } = $props();

  // Vs like coffees under ?ratings / ?dial (gate P4): the panel names the view; any explicit one offers
  // Back to defaults. The coffee page never writes the insights remembered view.
  let v = $derived(data.likeView);
  let explicit = $derived(Object.keys(v).length > 0);
  const lower = (s: string) => s[0].toLowerCase() + s.slice(1);
  const fixText = (f: LikeView) =>
    [f.ratings === 'all' && 'all ratings', f.dial === 'all' && 'all brews'].filter(Boolean).join(' and ');

  let clonePrefillData = $state<Partial<CoffeeRow> | null>(null);
  // The same modal with an empty form is "+ Add Coffee": stays on this page.
  let adding = $state(false);
  let addedSlug = $state<string | null>(null);

  function openModal(prefill: Partial<CoffeeRow>, add = false) {
    adding = add;
    clonePrefillData = prefill;
  }

  // Undo for the add/clone prompt: delete the new coffee (only when its id came back).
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

  // Unlink toasts with Undo: relinks the bean (the link action lives on /account/bean-conqueror).
  const unlinking: SubmitFunction = () => {
    const bean = data.beanConqueror, coffeeId = data.coffee.id;
    return async ({ result, update }) => {
      await update({ navigate: false });
      if (result.type !== 'success' || !bean) return;
      showToast(`Unlinked BQ bean "${bean.name}".`, { undo: () => postAction(`${home}/account/bean-conqueror?/linkBeanConqueror`, { beanId: bean.id, coffeeId }) });
    };
  };

  // Add and Clone both stay here and show the Open/Close popup.
  function cloneCreated() {
    addedSlug = (form && 'slug' in form ? form.slug : null) ?? null;
    addedId = form && 'id' in form && typeof form.id === 'number' && form.id > 0 ? form.id : null;
    clonePrefillData = null;
  }

  let shareUrl = $state<string | null>(null);
  let shareQrDataUrl = $state<string | null>(null);
  // Squares across the code plus its quiet zone: the QR is shown at >= 3 CSS px per square.
  let shareQrSquares = $state(0);
  let shareQrBox = $derived(Math.max(280, shareQrSquares * 3));

  // Bean Conqueror's share/QR format can't carry a half-step roast degree
  // or fractional cents (both are whole-number-only in their wire format —
  // see beanConquerorShare.ts) — surfaced here so the exact values this
  // coffee should actually have are obvious and easy to correct by hand
  // after importing, rather than silently trusting whatever number Bean
  // Conqueror displays.
  let shareRoastDegrees = $derived(data.roastLevels.find((r) => r.roast_level === data.coffee.roast_level)?.degrees_of_roast ?? null);

  async function shareToBeanConqueror() {
    // The share URL comes from the server load (protobufjs needs eval, blocked by the CSP).
    // qrcode is imported on click so every visitor doesn't download it for a button most never press.
    const { default: QRCode } = await import('qrcode');
    const url = data.bqShareUrl;
    const margin = 4;
    const qr = await QRCode.toDataURL(url, { margin, scale: 6 });
    // set together after the await, so a close during it never leaves half of them behind
    shareQrSquares = QRCode.create(url).modules.size + 2 * margin;
    shareUrl = url;
    shareQrDataUrl = qr;
  }

  // Closing the import overlay also drops ?bq=import from the address bar.
  let bqDlg = $state<HTMLDivElement>();
  function closeBqImport() {
    shareUrl = null;
    shareQrDataUrl = null;
    const q = new URLSearchParams(location.search);
    if (q.has('bq')) { q.delete('bq'); writeUrlParams(q); }
  }
  // Focus moves into the overlay (not a field) and goes back to the opener on close.
  $effect(() => {
    if (!bqDlg) return;
    const opener = document.activeElement as HTMLElement | null;
    bqDlg.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  });
  // Edit opens the overlay (the article stays visible behind it).
  let editMode = $state(false);
  // A shared ?bq=import link opens the import overlay on load.
  onMount(() => {
    if (bqImportRequested(page.url.searchParams)) void shareToBeanConqueror();
  });
  // On Deck's tile menu links here with ?edit=1: open the edit overlay once, then drop the param (after the router is up).
  afterNavigate(({ shallow, type }) => {
    if (shallow && type === 'goto') return;
    const q = new URLSearchParams(location.search);
    const edit = editRequested(q), clone = cloneRequested(q);
    if (!edit && !clone) return;
    q.delete('edit'); // dropped for everyone; only an admin gets the mode
    q.delete('clone');
    if (data.canEdit) {
      if (edit) editMode = true;
      if (clone) openModal(clonePrefill(formCoffee));
    }
    setTimeout(() => writeUrlParams(q), 0); // after afterNavigate returns: a shallow goto isn't allowed inside it
  });
  let detailImage = $derived(coffeeImage(data.coffee, `${data.coffee.coffee_name} label`));

  // Plain `$state(new Map())` does NOT give reactive Map operations in
  // Svelte 5 — $state only deep-proxies plain objects/arrays, not built-in
  // Map/Set, so in-place `.set()`/`.delete()` calls (exactly what
  // stageFieldChange/stageStatusAction/clearPending perform) would silently
  // fail to trigger re-renders. `SvelteMap` from `svelte/reactivity` is the
  // reactive, API-compatible replacement (found the hard way — via live
  // browser testing — while implementing this task originally).
  let pending = $state(new SvelteMap<number, PendingChange>());
  let commitError = $state<string | null>(null);
  let saving = $state(false);
  let savedSlug: string | undefined;

  // The edit overlay's form, when open — plain (not $state): only ever read synchronously from within saveChanges.
  let modalRef: { applyPendingEdits: () => Promise<boolean> } | null = null;

  // SvelteKit reuses this component when navigating from one coffee to
  // another (e.g. landing on a freshly saved clone), so per-coffee UI state
  // has to reset when the coffee changes — otherwise the previous coffee's
  // edit mode, staged edits and share QR carry over onto the new page. Keyed
  // on id, not slug, so a staged slug rename (same coffee) keeps its state.
  let shownCoffeeId = untrack(() => data.coffee.id);
  $effect.pre(() => {
    if (data.coffee.id === shownCoffeeId) return;
    shownCoffeeId = data.coffee.id;
    editMode = false;
    pending.clear();
    commitError = null;
    shareUrl = null;
    shareQrDataUrl = null;
    clonePrefillData = null;
  });

  function stageFields(fields: Record<string, string>) {
    stageFieldChange(pending, data.coffee.id, fields);
  }

  const formProps = $derived({
    roastLevels: data.roastLevels,
    roasters: data.roasters,
    roasterImages: data.roasterImages,
    origins: data.origins,
    processingMethods: data.processingMethods,
    restHistory: data.restHistory,
    subscriptions: data.subscriptions
  });
  let formCoffee = $derived.by(() => mergeStagedCoffee(data.coffee, pending.get(data.coffee.id)?.fields));

  async function saveChanges() {
    // Apply the open edit form's pending changes first, the same way its
    // own "Update" button would (same stageFields/onstage call) — otherwise
    // "Save changes" would silently ignore whatever is still sitting in the
    // form. A validation failure there (native required-field UI) aborts
    // the save, matching what clicking Update itself would do. Skipped when
    // this coffee is staged for deletion: the overlay's form is still mounted, and
    // stageStatusAction deliberately drops any staged field edit when
    // staging 'delete' (pendingChanges.ts) — applying the open form here
    // would silently re-attach fields onto that delete, letting a field
    // validation error block the delete or running a pointless update
    // right before it.
    const isDeleting = pending.get(data.coffee.id)?.statusAction === 'delete';
    if (editMode && !isDeleting && modalRef && !(await modalRef.applyPendingEdits())) return;

    saving = true;
    commitError = null;
    const changes = Array.from(pending.entries()).map(([id, change]) => ({ id, ...change }));
    let undoStates: States | null = null; // from commit-batch: what an Undo restores
    const wasDeleted = pending.get(data.coffee.id)?.statusAction === 'delete';

    try {
      const validateRes = await fetch(`${home}/api/coffees/validate-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes })
      });
      if (!validateRes.ok) throw new Error('Validation request failed');
      const { errors } = (await validateRes.json()) as { errors: { id: number; error: string }[] };
      if (errors.length > 0) {
        commitError = errors[0].error;
        saving = false;
        return;
      }

      const commitRes = await fetch(`${home}/api/coffees/commit-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes })
      });
      // commit-batch returns a real JSON body ({success, error}) even on a
      // non-2xx status, so parse it regardless of `.ok` — only fall back to
      // the generic error if parsing itself fails (network failure or a
      // genuinely non-JSON response).
      let commitResult: { success: boolean; error?: string; slugs?: Record<number, string>; before?: unknown[]; after?: unknown[] };
      try {
        commitResult = await commitRes.json();
      } catch {
        throw new Error('Commit request failed');
      }
      if (!commitResult.success) {
        commitError = commitResult.error ?? 'Save failed';
        saving = false;
        return;
      }
      savedSlug = commitResult.slugs?.[data.coffee.id];
      undoStates = { before: commitResult.before ?? [], after: commitResult.after ?? [] };
    } catch {
      commitError = 'Something went wrong saving your changes. Please check your connection and try again.';
      saving = false;
      return;
    }

    // Outside the try/catch above on purpose: the commit itself already
    // succeeded by this point, so a failure in goto()/refreshAll() must
    // not be misattributed to the save as a whole via the generic
    // catch-all error message.
    const toastText = coffeeToast(changes, () => data.coffee.coffee_name);
    if (toastText) showToast(toastText, undoable(changes) && undoStates ? { undo: async () => { await restoreStates(home, undoStates!); await refreshTracked(); } } : {});
    pending = new SvelteMap();
    editMode = false;
    saving = false;

    if (wasDeleted) {
      await goto(`${home}/coffees`);
      return;
    }
    if (savedSlug && savedSlug !== data.coffee.slug) {
      await goto(`${home}/coffees/${savedSlug}`);
      return;
    }
    await refreshTracked();
  }

  // The top-row icons apply at once (no Edit, no staging) with an Undo toast, and stay on this page. A delete keeps its
  // confirm (in CoffeeStatusActions) and has no page left to stay on, so it goes to /coffees and offers no Undo.
  async function quickAction(statusAction: string) {
    const changes = [{ id: data.coffee.id, statusAction }];
    let states: States;
    try {
      states = await commitChanges(home, changes);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Something went wrong.');
      return;
    }
    const text = coffeeToast(changes, () => data.coffee.coffee_name) ?? '';
    if (statusAction === 'delete') {
      showToast(text);
      await goto(`${home}/coffees`);
      return;
    }
    showToast(text, { undo: async () => { await restoreStates(home, states); await refreshTracked(); } });
    await refreshTracked();
  }

  function discardChanges() {
    pending = new SvelteMap();
    commitError = null;
    editMode = false;
  }

  beforeNavigate(({ cancel, shallow, type }) => {
    if (shallow && type === 'goto') return;
    if (hasPending(pending) && !confirm('You have unsaved changes. Leave without saving?')) {
      cancel();
    }
  });

  // "Back" is the browser's back whenever an in-app page came before (the list, Insights, a roaster's coffees...), so the
  // page we left returns with its scroll position and its URL state. Otherwise (direct link, reload, new tab) it stays a
  // plain link to /coffees. `from` is SvelteKit's navigation info: null on the first load, never document.referrer.
  let cameFromApp = $state(false);
  afterNavigate(({ from, shallow, type }) => {
    if (shallow && type === 'goto') return;
    cameFromApp = !!from;
  });

  function back(e: MouseEvent) {
    if (!cameFromApp || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    history.back();
  }

  $effect(() => {
    if (!browser) return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      if (hasPending(pending)) {
        e.preventDefault();
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  });
</script>

<svelte:head>
  <title>Bean Tracker - {data.coffee.coffee_name}</title>
</svelte:head>
<PreviewMeta preview={coffeePreview(data.coffee, detailImage)} />

<div class="detail-actions">
  <a class="button button-ghost detail-back" href="{home}/coffees" onclick={back}>&larr; Back</a>
  {#if data.canEdit}
    <div class="detail-status"><CoffeeStatusActions stable coffee={data.coffee} onaction={quickAction} /></div>
  {/if}
  <div class="detail-right">
    <button class="button button-secondary detail-import" type="button" onclick={shareToBeanConqueror}>
      Import into Bean Conqueror
    </button>
    <a class="button button-secondary detail-brew" href="{home}/coffees/{data.coffee.slug}/brew">Brew now</a>
    {#if showCopyButton(page.data)}
      <CopyDialog class="button button-secondary detail-copy" label="Copy to my account" done="Copied to your backlog" body={() => ({ kind: 'coffee', from: page.params.username, slug: data.coffee.slug })} />
    {/if}
    {#if data.canEdit}
      <button class="button button-secondary detail-add" type="button" onclick={() => openModal({}, true)}>+ Add Coffee</button>
      <button class="button button-secondary detail-clone" type="button" onclick={() => openModal(clonePrefill(formCoffee))}>
        Clone
      </button>
    {/if}
    {#if data.canEdit}
      <button class="button button-secondary detail-edit" type="button" onclick={() => (editMode = true)}>Edit</button>
    {/if}
    <ShareButton />
  </div>
</div>

<svelte:window onkeydown={(e) => shareUrl && e.key === 'Escape' && !e.defaultPrevented && closeBqImport()} />
{#if shareUrl && shareQrDataUrl}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (Escape is handled on the window) -->
  <div class="modal-backdrop" onclick={(e) => e.target === e.currentTarget && closeBqImport()}>
    <div class="modal bq-import" role="dialog" aria-modal="true" aria-labelledby="bq-import-title" tabindex="-1" bind:this={bqDlg}
>
      <div class="modal-head">
        <h2 id="bq-import-title">Import into Bean Conqueror</h2>
        <button type="button" class="button button-ghost button-icon" aria-label="Close" onclick={closeBqImport}><Icon name="x" /></button>
      </div>
      <div class="share-panel">
        <img
          class="share-qr"
          src={shareQrDataUrl}
          alt="QR code to import this coffee into Bean Conqueror"
          data-squares={shareQrSquares}
          style:width="min(100%, {shareQrBox}px)"
        />
        <div class="share-panel-text-and-button">
          <p class="text-muted share-panel-hint">Scan the QR code or click the button.</p>
          <a class="button button-secondary" href={shareUrl} target="_blank" rel="noopener noreferrer">Open in Bean Conqueror</a>
        </div>
      </div>
      <div class="share-panel-callout">
        <strong>Double-check these after importing</strong> — Bean Conqueror's share format can't carry exact
        half-step roast degrees or cents, so it may show something slightly off:
        <ul>
          <li>Roast level should be <strong>{shareRoastDegrees ?? '—'} beans</strong> ({data.coffee.roast_level ?? 'not set'})</li>
          {#if !data.hideCosts}<li>Cost should be <strong>{#if data.coffee.cost != null}<Usd n={data.coffee.cost} />{:else}—{/if}</strong></li>{/if}
        </ul>
      </div>
      <button type="button" class="button button-secondary bq-close" onclick={closeBqImport}>Close</button>
    </div>
  </div>
{/if}

  <article class="detail">
    <div class="detail-media">
      {#if detailImage}
        <img src={detailImage.src} alt={detailImage.alt} style:background-color={detailImage.fill} />
      {:else}
        <div class="detail-media-placeholder" aria-hidden="true">☕</div>
      {/if}
      {#if data.credit}
        <p class="text-muted image-credit">
          Image: <LeavingLink go="{home}/coffees/{data.coffee.slug}/go?to=credit" which="credit" leave={data.leaving.credit}>{data.credit.label}</LeavingLink>
        </p>
      {/if}
    </div>

    <div class="detail-body">
      <div class="detail-header">
        <div>
          <h1>
            <CoffeeName name={data.coffee.coffee_name} />
            {#if data.coffee.status === 'archive'}
              <span class="badge badge-fresh">Archive</span>
            {:else if data.coffee.status === 'open'}
              <span class="badge badge-warm">Open</span>
            {:else}
              <span class="badge badge-neutral">Backlog</span>
            {/if}
            {#if data.coffee.decaf}
              <span class="badge badge-decaf">Decaf</span>
            {/if}
            {#if isFrozen(data.coffee)}
              <span class="badge badge-frozen">Frozen</span>
            {/if}
          </h1>
          <p class="detail-roaster">{data.coffee.roaster}</p>
          {#if data.coffee.product_url}
            <p class="text-muted">
              <LeavingLink go="{home}/coffees/{data.coffee.slug}/go?to=product" which="product" leave={data.leaving.product}>Product page ↗</LeavingLink>
            </p>
          {/if}
          <p class="text-muted">
            <small>Added {formatDate(data.coffee.created_at)} · Updated <Stamp iso={data.coffee.updated_at} minute /></small>
          </p>
          {#if data.beanConqueror}
            <div class="bc-link-line text-muted">
              <span>
                {'Bean Conqueror: '}<CoffeeName name={data.beanConqueror.name} />{` · ${data.beanConqueror.brewCount} ${data.beanConqueror.brewCount === 1 ? 'brew' : 'brews'}`}
              </span>
              {#if data.canEdit}
                <form method="POST" action="?/unlinkBeanConqueror" use:enhance={unlinking}>
                  <button class="button button-ghost" type="submit">Unlink</button>
                </form>
              {/if}
            </div>
            {#if form && 'unlinkError' in form}
              <p class="badge badge-urgent">{form.unlinkError}</p>
            {/if}
          {/if}
        </div>
      </div>

      <!-- A detail row, hidden when blank (Origin and Processing, with a dash, are written out below). -->
      {#snippet detail(name: CoffeeOriginField)}
        {#if data.coffee[name]}
          <div class="stat">
            <span class="stat-label">{COFFEE_ORIGIN_LABELS[name]}</span>
            <span class="stat-value">{data.coffee[name]}</span>
          </div>
        {/if}
      {/snippet}

      <section class="detail-section first-section" data-section="origin">
        <HeadingAnchor id="origin-details">Origin</HeadingAnchor>
        <div class="stat-grid">
          <div class="stat">
            <span class="stat-label">Type</span>
            <span class="stat-value">{data.coffee.blend ? 'Blend' : 'Single origin'}</span>
          </div>
          <div class="stat">
            <span class="stat-label">Origin</span>
            <span class="stat-value">{data.coffee.origin ? originWithFlag(data.coffee.origin) : '—'}</span>
          </div>
          {#each ['region', 'producer', 'farm', 'variety'] as const as name (name)}
            {@render detail(name)}
          {/each}
          <div class="stat">
            <span class="stat-label">Processing</span>
            <span class="stat-value">{data.coffee.processing ?? '—'}</span>
          </div>
          {#each ['elevation', 'harvest_time', 'certification', 'tasting_notes'] as const as name (name)}
            {@render detail(name)}
          {/each}
        </div>
        {#if data.coffee.bean_base_id}
          <p class="text-muted"><small>From <a href="https://www.loffeelabs.com" target="_blank" rel="noopener noreferrer">Loffee Labs Bean Base</a></small></p>
        {/if}
      </section>

      <section class="detail-section" data-section="bag">
        <HeadingAnchor id="bag">Bag</HeadingAnchor>
        <div class="stat-grid">
          <div class="stat">
            <span class="stat-label">Roast level</span>
            <span class="stat-value">{data.coffee.roast_level ?? '—'}</span>
          </div>
          <div class="stat">
            <span class="stat-label">Amount</span>
            <span class="stat-value">{data.coffee.amount_g != null ? formatBag(data.coffee.amount_g, data.coffee.grams_left) : '—'}</span>
          </div>
          {#if !data.hideCosts}
          <div class="stat">
            <span class="stat-label">Cost</span>
            <span class="stat-value">{#if data.coffee.cost != null}<Usd n={data.coffee.cost} />{:else}—{/if}</span>
          </div>
          <div class="stat">
            <span class="stat-label">Cost/gram</span>
            <span class="stat-value">
              {#if data.coffee.cost_per_gram != null}<Usd n={data.coffee.cost_per_gram} />{:else}—{/if}
            </span>
          </div>
          {/if}
          <div class="stat">
            <span class="stat-label">Subscription</span>
            <span class="stat-value">{#if data.subscription}<a href="{home}/subscriptions">{data.subscription}</a>{:else}—{/if}</span>
          </div>
          <div class="stat">
            <span class="stat-label">Urgency</span>
            <span class="stat-value" style={urgencyColorStyle(data.coffee.urgency_rating)}>
              {data.coffee.urgency_rating === 'Done' ? 'Done' : Math.round(Number(data.coffee.urgency_rating))}
            </span>
          </div>
        </div>
      </section>

      <section class="detail-section timing" data-section="timing">
        <HeadingAnchor id="timing">Timing</HeadingAnchor>
        <div class="stat-grid timing-grid" class:has-fave={data.favoriteGrind.length}
          class:has-extra={data.coffee.frozen_start_date || data.coffee.frozen_end_date || data.coffee.opened_date || (data.coffee.status === 'archive' && data.coffee.moved_date)}>
          <div class="stat">
            <span class="stat-label">Roast date</span>
            <span class="stat-value">{formatDate(data.coffee.roast_date ?? '—')}</span>
          </div>
          <div class="stat">
            <span class="stat-label">Days since roast</span>
            <span class="stat-value">
              {data.coffee.days_since_roast != null ? `${data.coffee.days_since_roast}d` : '—'}
            </span>
          </div>
          <div class="stat">
            <span class="stat-label">Drink after</span>
            <span class="stat-value">{formatDate(data.coffee.drink_after ?? '—')}</span>
          </div>
          <div class="stat">
            <span class="stat-label">Recommended rest</span>
            <span class="stat-value">
              {data.coffee.rest_days_low ?? '—'}–{data.coffee.rest_days_high ?? '—'} days
            </span>
          </div>
          <div class="stat">
            <span class="stat-label">Drink before</span>
            <span class="stat-value">{formatDate(data.coffee.drink_before ?? '—')}</span>
          </div>
          {#if data.coffee.frozen_start_date}
            <div class="stat">
              <span class="stat-label">Frozen start</span>
              <span class="stat-value">{formatDate(data.coffee.frozen_start_date)}</span>
            </div>
          {/if}
          {#if data.coffee.frozen_end_date}
            <div class="stat">
              <span class="stat-label">Frozen end</span>
              <span class="stat-value">{formatDate(data.coffee.frozen_end_date)}</span>
            </div>
          {/if}
          {#if data.coffee.opened_date}
            <div class="stat">
              <span class="stat-label">Opened</span>
              <span class="stat-value">{formatDate(localDate(data.coffee.opened_date))}</span>
            </div>
          {/if}
          {#if data.coffee.status === 'archive' && data.coffee.moved_date}
            <div class="stat">
              <span class="stat-label">Archived on</span>
              <span class="stat-value">{formatDate(localDate(data.coffee.moved_date))}</span>
            </div>
          {/if}
          {#if data.favoriteGrind.length}<FavoriteGrind items={data.favoriteGrind} />{/if}
        </div>
      </section>
      {#if data.like}
        {@const l = data.like}
        <section class="detail-section" data-section="like">
          <HeadingAnchor id="vs-like-coffees">Vs like coffees</HeadingAnchor>
          <p class="text-muted">Compared with {data.coffee.decaf ? '' : 'caffeinated '}{l.label}: all time, <span class="setting-name">{lower(DIAL_LABEL[v.dial ?? 'dialed'])}</span>, <span class="setting-name">{lower(RATINGS_LABEL[v.ratings ?? 'current'])}</span>.{#if explicit}{' '}<a href="{home}/coffees/{data.coffee.slug}" data-sveltekit-reset="false">Back to defaults</a>{/if}</p>
          <div class="stat-grid">
            <div class="stat">
              <span class="stat-label">Score</span>
              <span class="stat-value">{l.score.toFixed(1)}{#if l.sample.small}{' '}<SampleNote s={l.sample} />{/if}</span>
            </div>
            <div class="stat"><span class="stat-label">Like coffees</span><span class="stat-value">{l.groupMean.toFixed(1)}</span></div>
            <div class="stat"><span class="stat-label">Gap</span><span class="stat-value {deltaInk(l.gap)}">{likeGap(l.gap)}</span></div>
            <div class="stat"><span class="stat-label">Rank</span><span class="stat-value">{l.place}</span></div>
          </div>
        </section>
      {:else if data.noLike}
        {@const n = data.noLike}
        <!-- Why there's no panel (gate P4): one line, its counts in the tip, and a link to the nearest view that has one. -->
        <section class="detail-section" data-section="like">
          <HeadingAnchor id="vs-like-coffees">Vs like coffees</HeadingAnchor>
          <p class="text-muted like-none">
            <TextTip label={n.why} tip={{ title: 'Why no comparison', rows: n.rows }} />
            {#if n.fix}<a href="?{insightsParams(n.fix)}" data-sveltekit-reset="false">Compare with {fixText(n.fix)}</a>{/if}
            {#if explicit}<a href="{home}/coffees/{data.coffee.slug}" data-sveltekit-reset="false">Back to defaults</a>{/if}
          </p>
        </section>
      {/if}
    </div>
  </article>

{#if data.canEdit && editMode}
  <CoffeeEditModal
    bind:this={modalRef}
    mode="edit"
    coffee={formCoffee}
    formProps={formProps}
    formError={commitError}
    {saving}
    hasStaged={pending.has(data.coffee.id)}
    onstage={stageFields}
    onsave={saveChanges}
    oncancel={discardChanges}
  >
    {#snippet title()}<CoffeeName name={data.coffee.coffee_name} />{/snippet}
    {#snippet statusActions()}
      <CoffeeStatusActions stable coffee={data.coffee} pressed={pending.get(data.coffee.id)?.statusAction} disabled={saving} onaction={(a) => stageStatusAction(pending, data.coffee.id, a)} />
    {/snippet}
  </CoffeeEditModal>
{/if}

{#if clonePrefillData}
  <CoffeeEditModal
    mode={adding ? 'add' : 'clone'}
    prefill={clonePrefillData}
    formProps={formProps}
    formError={form?.error ?? null}
    oncancel={() => (clonePrefillData = null)}
    onsuccess={cloneCreated}
  >
    {#snippet title()}{adding ? 'Add Coffee' : 'Clone '}{#if !adding}<CoffeeName name={data.coffee.coffee_name} />{/if}{/snippet}
  </CoffeeEditModal>
{/if}

<AddedToast bind:slug={addedSlug} undo={undoAdded} />

<style>
  .bq-import { display: grid; gap: var(--space-3); }
  .modal-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
  .modal-head h2 { margin: 0; }
  .modal-head .button { margin: 0; min-width: 44px; }
  .bq-import .share-panel-callout { margin-top: 0; }
  .bq-close { margin: 0; justify-self: stretch; }
  /* Directly below the header, which already ends in its own margin. */
  .first-section {
    margin-top: 0;
  }
  /* Timing: children 1-5 are Roast date, Days since roast, Drink after, Recommended rest, Drink before, so two columns
     read Roast | Days / After | Rest / Before. From 30rem, three columns with Recommended rest under Days since roast and
     Drink before under Drink after (the cell under Roast date takes the first Frozen/Opened/Archived extra). From 48rem
     the Favorite grind block takes the 4th column on over both rows. Below that it is last, at full width. */
  .timing {
    container-type: inline-size;
  }
  .timing-grid > :global(.fave) {
    grid-column: 1 / -1;
  }
  @container (min-width: 30rem) {
    .timing-grid {
      grid-template-columns: repeat(3, minmax(7.5rem, 1fr));
    }
    .timing-grid > :nth-child(1) { grid-area: 1 / 1; }
    .timing-grid > :nth-child(2) { grid-area: 1 / 2; }
    .timing-grid > :nth-child(3) { grid-area: 1 / 3; }
    .timing-grid > :nth-child(4) { grid-area: 2 / 2; }
    .timing-grid > :nth-child(5) { grid-area: 2 / 3; }
  }
  /* From 48rem the facts grid above has 5+ columns (auto-fill, 140px); Timing uses the same tracks so the columns line
     up, with the Favorite grind block over both rows from the 4th column to the end. */
  @container (min-width: 48rem) {
    .has-fave {
      grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    }
    /* The block may be taller than the dates: the last row absorbs the extra height (an extra stat sits in the third row),
       so the dates above stay together. */
    .has-fave {
      grid-template-rows: auto 1fr;
    }
    .has-fave.has-extra {
      grid-template-rows: auto auto 1fr;
    }
    .has-fave > :global(.fave) { grid-area: 1 / 4 / span 2 / -1; }
    .has-extra > :global(.fave) { grid-area: 1 / 4 / span 3 / -1; }
  }
  /* Four stats: auto-fit so a wide screen has no blank fifth track. */
  .detail-roaster {
    margin: calc(var(--space-2) - var(--space-4)) 0 var(--space-3);
    font-family: var(--font-display);
    font-size: 1.125rem;
    font-weight: 600;
    line-height: 1.25;
  }

  [data-section='like'] .stat-grid {
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  }
  .like-none {
    margin: 0;
  }
  .like-none a {
    margin-left: var(--space-2);
  }
  .bc-link-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
</style>
