<script lang="ts">
  import { COFFEE_ORIGIN_LABELS, type CoffeeOriginField } from '#lib/types.ts';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import Usd from '#lib/components/Usd.svelte';
  import PreviewMeta from '#lib/components/PreviewMeta.svelte';
  import { coffeePreview } from '#lib/linkPreview.ts';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import { untrack, onMount, flushSync } from 'svelte';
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
  import FloatTip from '#lib/components/FloatTip.svelte';
  import CoffeeSearch from '#lib/components/CoffeeSearch.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import { drinkNote, freshness, restWord, roastStep, showsUrgency } from '#lib/restState.ts';
  import TileMeter, { type MeterSegment } from '#lib/components/TileMeter.svelte';
  import { urgencyColorStyle } from '#lib/urgencyColor.ts';
  import AddedToast from '#lib/components/AddedToast.svelte';
  import type { CoffeeRow } from '#lib/types.ts';
  import { formatBag, formatGrams } from '#lib/grams.ts';
  import SampleNote from '#lib/components/SampleNote.svelte';
  import { deltaInk } from '#lib/components/deltaColor.ts';
  import { averageText, bqRatingText, gapText } from '#lib/rating.ts';
  import CopyDialog from '#lib/components/CopyDialog.svelte';
  import { showCopyButton } from '#lib/copyToAccount.ts';
  import SeeDetails from './SeeDetails.svelte';
  import { chipLabel } from '#lib/sample.ts';
  import LeavingLink from './LeavingLink.svelte';
  import RatingTile from './RatingTile.svelte';
  import { labelTip, truncTip } from '#lib/components/labelTip.ts';
  import { grindTipLines } from '#lib/grindTipLines.ts';
  import TextTip from '#lib/components/TextTip.svelte';
  import type { Tip } from '#lib/components/TipBody.svelte';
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
  const unlinking: SubmitFunction = ({ cancel }) => {
    const bean = data.beanConqueror, coffeeId = data.coffee.id;
    // Same native confirm as Delete; unlinking only detaches the bean, so its brews stay in BQ but stop counting here.
    if (bean && !confirm(`Unlink BQ bean "${bean.name}"${bean.portions > 1 ? ` (all ${bean.portions} parts of the split bag)` : ''} from this coffee? Its brews stay in BQ but no longer count toward it.`)) return cancel();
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
  // Squares across the code (no margin: the white tile around it is the quiet zone). The QR is shown at >= 3 CSS px per square,
  // inside a tile with 12px padding and a 1px border; the tile (and the row and button above and below it) is at least 280px.
  let shareQrSquares = $state(0);
  let shareQrBox = $derived(Math.max(280, shareQrSquares * 3 + 26)); // 26 = the tile's 2 x 12px padding + 2 x 1px border

  async function shareToBeanConqueror() {
    // The share URL comes from the server load (protobufjs needs eval, blocked by the CSP).
    // qrcode is imported on click so every visitor doesn't download it for a button most never press.
    const { default: QRCode } = await import('qrcode');
    const url = data.bqShareUrl;
    const qr = await QRCode.toDataURL(url, { margin: 0, scale: 6 });
    // set together after the await, so a close during it never leaves half of them behind
    shareQrSquares = QRCode.create(url).modules.size;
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
  const notes = $derived((data.coffee.tasting_notes ?? '').split(',').map((n) => n.trim()).filter(Boolean));
  // Tasting notes show at most 2 lines of chips; what doesn't fit folds into a "+N more" chip that opens the rest in a tip. Measured
  // from the real layout (and again on resize), so it follows the width, the font and the chips' own lengths.
  let notesEl = $state<HTMLUListElement>();
  let moreBtn = $state<HTMLButtonElement>();
  let folded = $state(0);
  let moreOpen = $state(false);
  function fitNotes() {
    if (!notesEl) return;
    const lis = [...notesEl.querySelectorAll<HTMLElement>('li.note')];
    notesEl.dataset.fit = ''; // measured from here: the first-paint cap (CSS) comes off
    folded = 0;
    flushSync();
    const tops = [...new Set(lis.map((l) => l.offsetTop))];
    if (tops.length <= 2) return;
    for (let k = lis.findIndex((l) => l.offsetTop > tops[1]); k >= 0; k--) {
      folded = lis.length - k;
      flushSync();
      if (k === 0 || (moreBtn && moreBtn.closest('li')!.offsetTop <= tops[1])) break; // the "+N more" chip sits on line 2
    }
  }
  $effect(() => {
    void notes;
    if (!notesEl) return;
    let w = -1;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      if (notesEl!.clientWidth === w) return;
      w = notesEl!.clientWidth;
      moreOpen = false;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fitNotes); // not inside the observer's callback: fitting changes the list's height
    });
    ro.observe(notesEl);
    void document.fonts?.ready.then(fitNotes);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  });

  const rested = $derived(restWord(data.coffee, data.today));
  const fresh = $derived(freshness(data.coffee));
  const hasRest = $derived(data.coffee.rest_days_low != null || data.coffee.rest_days_high != null);
  // Under the Freshness bar: the peak window's countdown (restState.ts drinkNote).
  const drinkNoteText = $derived(drinkNote(data.coffee));
  const TONE = { 'Not ready yet': 'gray', 'Ready to drink now': 'green', 'Past peak': 'yellow', 'Far past peak': 'red' } as const;
  const freshSegments = $derived<MeterSegment[]>((fresh?.segments ?? []).map((s) => ({ key: s.state, tone: TONE[s.state], pct: s.pct })));
  // Bag bar: red under 25% left, yellow to 50%, green above.
  const BAG_SEGMENTS: MeterSegment[] = [{ key: 'Low', tone: 'red', pct: 25 }, { key: 'Half', tone: 'yellow', pct: 25 }, { key: 'Plenty', tone: 'green', pct: 50 }];
  const roastSteps = $derived(roastStep(data.roastLevels.find((r) => r.roast_level === data.coffee.roast_level)?.degrees_of_roast));
  // Favorites: the top grinder (the best-rated, else the first) and a tip with every grinder's favorite (and a better-rated bag of the same coffee, with a link).
  // Ratings here are brew ratings, shown on the chosen brew scale (#335); colors and picks keep the stored numbers.
  const brewMax = $derived(page.data.ratingShown.brew.max);
  const single = (r: number) => bqRatingText(r, brewMax);
  const average = (r: number) => averageText(r, brewMax);
  const gap = (g: number) => gapText(g, brewMax);
  const topGrind = $derived(data.favoriteGrind.find((g) => g.best) ?? data.favoriteGrind[0] ?? null);
  const gearLine = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');
  const others = $derived(data.favoriteGrind.filter((g) => g.other));
  const grinderNames = $derived(data.favoriteGrind.map((g) => g.grinder));
  const grindTip = $derived<Tip>({
    wide: true,
    title: 'Favorite grind setting',
    groups: [
      ...data.favoriteGrind.map((g) => ({
        title: g.on,
        rows: g.best
          ? [['Setting', g.best.setting ?? '—'], ['Rating', single(g.best.rating)], ...(g.best.dripper ? [['Dripper', g.best.dripper]] : []), ...(g.best.filter ? [['Filter', g.best.filter]] : []), ['Brewed', formatDate(g.best.date)]] as [string, string][]
          : [['Brews', `${g.brews}, no ratings`]] as [string, string][]
      })),
      ...others.map((g) => {
        const o = g.other!;
        return { title: `Higher-rated bag on ${g.on}`, rows: [['Setting', o.setting ?? '—'], ['Rating', single(o.rating)], ['Roasted', formatDate(o.roastDate ?? '—')], [page.data.brewer.byName[o.dripper ?? ''] ?? page.data.brewer.label, o.dripper ?? '—'], ...(o.filter ? [['Filter', o.filter]] : []), ['Brewed', formatDate(o.date)]] as [string, string][] };
      })
    ]
  });
  const bestTip = $derived<Tip | null>(data.bestBrew ? (data.bestBrew.tip as Tip) : null);
  // A burr set's name is long: its row wraps, instead of the labels giving way to it.
  const bestLong = $derived(!!bestTip?.groups?.some((g) => g.rows.some(([l]) => l === 'Burrs')));
  // Vs like coffees' tip rows: the sample caveat when small. The sentence and links are in the tip's body (the page markup).
  const likeTip = $derived<Tip>(data.like
    ? { title: 'Vs like coffees', rows: [['Score', average(data.like.score)], ['Group average', average(data.like.groupMean)], ['Place', data.like.place]], ...(data.like.sample.small ? { sample: { s: data.like.sample } } : {}) }
    : { title: 'Why no comparison', rows: data.noLike?.rows ?? [] });
  // The second row of tiles: how many of Rating, Favorite grind, Best brew and Vs like coffees there are (each takes an equal share of the row).
  // No rating and no comment: no tile, and the first rating is given in the coffee form.
  const ratingTile = $derived(data.rating && (data.rating.site || data.rating.bq || data.rating.comment) ? data.rating : null);
  const row2 = $derived((ratingTile ? 1 : 0) + (topGrind ? 1 : 0) + (data.bestBrew ? 1 : 0) + (data.like || data.noLike ? 1 : 0));
  const bagLeft = $derived(`${data.coffee.grams_left != null ? formatGrams(data.coffee.grams_left) : '—'} left of ${data.coffee.amount_g != null ? formatBag(data.coffee.amount_g, null) : '—'}`);
  const freshDetail = $derived([hasRest ? `Ideal rest ${data.coffee.rest_days_low ?? '—'}–${data.coffee.rest_days_high ?? '—'} days` : '', drinkNoteText].filter(Boolean).join(' · '));
  const urgency = $derived(data.coffee.urgency_rating);
  const showUrgency = $derived(showsUrgency(data.coffee));
  // The Bag bar: grams left out of the bag (only when a linked bean says how many are left).
  const bagPct = $derived(data.coffee.amount_g && data.coffee.grams_left != null ? Math.max(0, Math.min(100, Math.round((data.coffee.grams_left / data.coffee.amount_g) * 100))) : null);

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
  <noscript><style>.notes:not([data-fit]) { max-height: none !important; overflow: visible !important; }</style></noscript>
</svelte:head>
<PreviewMeta preview={coffeePreview(data.coffee, detailImage)} />

<svelte:window onkeydown={(e) => shareUrl && e.key === 'Escape' && !e.defaultPrevented && closeBqImport()} />
<svelte:document onkeydown={(e) => e.key === 'Escape' && (moreOpen = false)} onclick={(e) => moreOpen && !(e.target as Element).closest('.more, .float-tip') && (moreOpen = false)} />
{#if shareUrl && shareQrDataUrl}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (Escape is handled on the window) -->
  <div class="modal-backdrop" onclick={(e) => e.target === e.currentTarget && closeBqImport()}>
    <div class="modal bq-import" role="dialog" aria-modal="true" aria-labelledby="bq-import-title" tabindex="-1" bind:this={bqDlg}
      style:--bq-box="{shareQrBox}px">
      <div class="modal-head">
        <h2 id="bq-import-title">Import into BQ</h2>
        <button type="button" class="button button-ghost button-icon" aria-label="Close" onclick={closeBqImport}><Icon name="x" /></button>
      </div>
      <div class="bq-coffee">
        {#if detailImage}<span class="bq-thumb" style:background-color={detailImage.fill}><img src={detailImage.src} alt="" /></span>{/if}
        <span class="bq-coffee-text">
          <strong><CoffeeName name={data.coffee.coffee_name} /></strong>
          <span class="text-muted">{data.coffee.roaster}</span>
        </span>
      </div>
      <div class="bq-qr-tile">
        <img src={shareQrDataUrl} alt="QR code to import this coffee into Bean Conqueror" data-squares={shareQrSquares} />
      </div>
      <p class="text-muted bq-help">Scan with your phone's camera or the BQ app.</p>
      <a class="button bq-open" href={shareUrl} target="_blank" rel="noopener noreferrer">Open in BQ on this device</a>
    </div>
  </div>
{/if}

<div class="coffee-outer"><div class="coffee-wrap">
<div class="detail-top">
  <a class="button button-ghost detail-back" href="{home}/coffees" onclick={back}>&larr; Back</a>
  <div class="coffee-search-slot">{#key home}<CoffeeSearch {home} placement="page" />{/key}</div>
  <ShareButton icon />
</div>

  <article class="coffee-page" class:rated={!!ratingTile}>
    <section class="banner" class:no-photo={!detailImage} style:background-color={detailImage?.fill} style:--dark={detailImage?.banner ?? '#000'} style:--fill={detailImage?.fill}>
      {#if detailImage}
        <img class="banner-photo" src={detailImage.src} alt={detailImage.alt} style:background-color={detailImage.fill} />
      {/if}
      <div class="banner-text">
        <p class="banner-roaster">
          {data.coffee.roaster}
          {#if data.coffee.product_url}
            · <LeavingLink go="{home}/coffees/{data.coffee.slug}/go?to=product" which="product" leave={data.leaving.product}>Product page ↗</LeavingLink>
          {/if}
        </p>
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
        {#if notes.length}
          <ul class="notes" aria-label="Tasting notes" bind:this={notesEl}>
            {#each notes as n, i (i)}<li class="note" hidden={i >= notes.length - folded}>{n}</li>{/each}
            {#if folded}<li class="more"><button type="button" bind:this={moreBtn} aria-expanded={moreOpen} aria-haspopup="true" aria-controls={moreOpen ? 'notes-more' : undefined} aria-describedby={moreOpen ? 'notes-more' : undefined} onclick={() => (moreOpen = !moreOpen)}>+{folded} more</button></li>{/if}
          </ul>
        {/if}
      </div>
    </section>

    <div class="page-actions" class:has-copy={!data.canEdit && showCopyButton(page.data)}>
      <a class="button tb-brew detail-brew" href="{home}/coffees/{data.coffee.slug}/brew"><Icon name="coffee" />Brew now</a>
      {#if data.canEdit}
        <div class="detail-status"><CoffeeStatusActions stable labels coffee={data.coffee} onaction={quickAction} /></div>
        <div class="tb-group tb-edit">
          <button class="button button-secondary detail-edit" type="button" onclick={() => (editMode = true)}><Icon name="edit" />Edit</button>
          <button class="button button-secondary detail-clone" type="button" onclick={() => openModal(clonePrefill(formCoffee))}><Icon name="clone" />Clone</button>
          <button class="button button-secondary detail-add" type="button" onclick={() => openModal({}, true)}><Icon name="plus" />Add coffee</button>
        </div>
      {/if}
      <div class="tb-group tb-import">
        <button class="button button-secondary detail-import" type="button" onclick={shareToBeanConqueror}>Import into BQ</button>
        {#if showCopyButton(page.data)}
          <CopyDialog class="button button-secondary detail-copy" label="Copy to my account" done="Copied to your backlog" body={() => ({ kind: 'coffee', from: page.params.username, slug: data.coffee.slug })} />
        {/if}
      </div>
    </div>

    <!-- A detail field, hidden when blank. -->
    {#snippet detail(name: CoffeeOriginField)}
      {#if data.coffee[name]}
        <div class="stat">
          <span class="stat-label">{COFFEE_ORIGIN_LABELS[name]}</span>
          <span class="stat-value">{data.coffee[name]}</span>
        </div>
      {/if}
    {/snippet}
    {#snippet field(label: string, value: string)}
      <div class="stat">
        <span class="stat-label">{label}</span>
        <span class="stat-value">{value}</span>
      </div>
    {/snippet}

    <div class="tiles-box">
    <div class="tiles">
      <div class="tile tile-glance" data-tile="glance">
        <span class="stat-label tile-head">At a glance</span>
        <dl class="glance">
          <div><Icon name="drop" /><dt>Processing</dt><dd>{data.coffee.processing ?? '—'}</dd></div>
          <div><Icon name="fire" /><dt>Roast level</dt><dd>{data.coffee.roast_level ?? '—'}{#if roastSteps}
            <span class="roast-meter" role="img" aria-label="Roast step {roastSteps} of 5">{#each [1, 2, 3, 4, 5] as k (k)}<i class:on={k <= roastSteps} style:--roast="color-mix(in srgb, #d9b98a {100 - (k - 1) * 25}%, #3b2417)"></i>{/each}</span>{/if}</dd></div>
          <div><Icon name="calendar-blank" /><dt>Roast date</dt><dd>{data.coffee.roast_date ? formatDate(data.coffee.roast_date) : '—'}</dd></div>
        </dl>
      </div>
      <div class="tile" data-tile="bag">
        <HeadingAnchor id="bag" level={2} class="stat-label tile-head">Bag</HeadingAnchor>
        <div class="tile-main">
          <span class="tile-big">{data.coffee.amount_g != null ? formatBag(data.coffee.amount_g, null) : '—'}</span>
          <span class="tile-side">
            {#if !data.hideCosts && data.coffee.cost != null}<b><Usd n={data.coffee.cost} /></b>{/if}
            {#if !data.hideCosts && data.coffee.cost_per_gram != null}<span><Usd n={data.coffee.cost_per_gram} />/g</span>{/if}
          </span>
        </div>
        <TileMeter segments={BAG_SEGMENTS} marker={bagPct ?? 0} disabled={bagPct == null} label="{data.coffee.grams_left != null ? formatGrams(data.coffee.grams_left) : 'Unknown'} left of {data.coffee.amount_g != null ? formatGrams(data.coffee.amount_g) : 'an unknown amount'}" />
        <div class="tile-detail bag-detail" use:labelTip={`${bagLeft}${data.subscription ? ` · Subscription: ${data.subscription}` : ''}`}>
          <span class="bag-left">{bagLeft}</span>
          {#if data.subscription}<span class="sub-line"><Icon name="arrows-clockwise" /><a class="sub-link" href="{home}/subscriptions" aria-label="Subscription: {data.subscription}">{data.subscription}</a></span>{/if}
        </div>
      </div>
      <div class="tile" data-tile="freshness">
        <span class="stat-label tile-head">Freshness</span>
        <div class="tile-main">
          <span class="tile-big">{data.coffee.days_since_roast != null ? `${data.coffee.days_since_roast}d` : '—'}</span>
          <span class="tile-side" use:labelTip={[rested, showUrgency ? `Urgency ${urgency === 'Done' ? 'Done' : Math.round(Number(urgency))}` : ''].filter(Boolean).join(' · ')}>
            {#if rested}<b class="ell">{rested}</b>{/if}
            {#if showUrgency}<span class="urgency">Urgency <b class="urgency-value" style={urgencyColorStyle(urgency)}>{urgency === 'Done' ? 'Done' : Math.round(Number(urgency))}</b></span>{/if}
          </span>
        </div>
        {#if fresh}
          <TileMeter segments={freshSegments} marker={fresh.marker} label="Freshness: {rested ? `${rested}, ` : ''}day {data.coffee.days_since_roast}" />
        {:else}
          <TileMeter segments={[]} marker={0} disabled label="Freshness unknown" />
        {/if}
        <div class="tile-detail" use:labelTip={freshDetail}>{freshDetail}</div>
      </div>
    </div>
    </div>

    <section class="info-card" data-section="origin">
      <HeadingAnchor id="origin-details">Origin</HeadingAnchor>
      <div class="stat-grid">
        {@render field('Origin', data.coffee.origin ? originWithFlag(data.coffee.origin) : '—')}
        {#each ['region', 'producer', 'farm'] as const as name (name)}
          {@render detail(name)}
        {/each}
        {@render field('Type', data.coffee.blend ? 'Blend' : 'Single origin')}
        {@render detail('variety')}
        {#each ['elevation', 'harvest_time', 'certification'] as const as name (name)}
          {@render detail(name)}
        {/each}
      </div>
    </section>

    <section class="info-card" data-section="timeline">
      <HeadingAnchor id="timing">Timeline</HeadingAnchor>
      <div class="stat-grid">
        {@render field('Roasted', data.coffee.roast_date ? formatDate(data.coffee.roast_date) : '—')}
        {#if data.coffee.drink_after || data.coffee.drink_before}
          {@render field('Rest window', `${data.coffee.drink_after ? formatDate(data.coffee.drink_after) : '—'} → ${data.coffee.drink_before ? formatDate(data.coffee.drink_before) : '—'}`)}
        {/if}
        {#if data.coffee.opened_date}{@render field('Opened', formatDate(localDate(data.coffee.opened_date)))}{/if}
        {#if data.coffee.frozen_start_date}{@render field('Frozen', `${formatDate(data.coffee.frozen_start_date)} – ${data.coffee.frozen_end_date ? formatDate(data.coffee.frozen_end_date) : 'now'}`)}{/if}
        {#if data.coffee.status === 'archive' && data.coffee.moved_date}{@render field('Archived on', formatDate(localDate(data.coffee.moved_date)))}{/if}
      </div>
    </section>

    {#if row2}
    <div class="tiles-box">
    <!-- A rating tile alone takes half the row, not all of it. -->
    <div class="tiles second" class:four={row2 === 4} style:--cols={row2 === 1 && ratingTile ? 2 : row2}>
      {#if ratingTile}
        {#key data.coffee.id}<RatingTile rating={ratingTile} url="{home}/coffees/{data.coffee.slug}" owner={data.canEdit} />{/key}
      {/if}
      {#if topGrind}
        <div class="tile" data-tile="grind">
          <div class="tile-headrow">
            <span class="stat-label tile-head">Favorite grind</span>
            <SeeDetails what="Favorite grind" tip={grindTip}>{#each others as g, i (g.on + i)}<a class="see-coffee" href="{home}/coffees/{g.other!.slug}">See coffee{others.length > 1 ? ` (${g.on})` : ''}</a>{/each}</SeeDetails>
          </div>
          <div class="tile-main">
            <span class="tile-big">{topGrind.best?.setting ?? '—'}</span>
            <span class="tile-side">{#if topGrind.best}<span class="ell">Rated <b>{single(topGrind.best.rating)}</b></span>{:else}<span class="ell">{topGrind.brews} {topGrind.brews === 1 ? 'brew' : 'brews'}</span>{/if}</span>
          </div>
          <div class="tile-detail rows"><span use:truncTip={grindTipLines(topGrind.on, grinderNames)}>{topGrind.on}</span><span>{topGrind.best?.dripper ?? topGrind.best?.filter ?? ''}</span></div>
        </div>
      {/if}
      {#if data.bestBrew}
        {@const bb = data.bestBrew}
        <div class="tile" data-tile="best">
          <div class="tile-headrow">
            <span class="stat-label tile-head">Best brew</span>
            <SeeDetails what="Best brew" tip={bestTip ?? undefined} values={bestLong} />
          </div>
          <div class="tile-main">
            <span class="tile-big">{single(bb.rating)}</span>
            <span class="tile-side"><span class="ell">{formatDate(bb.date)}</span></span>
          </div>
          <div class="tile-detail rows">{#if data.gearHidden}<span>Gear is private</span>{:else}<span use:truncTip={grindTipLines(gearLine(bb.setting, bb.on), grinderNames)}>{gearLine(bb.setting, bb.on)}</span><span>{bb.dripper ?? ''}</span>{/if}</div>
        </div>
      {/if}
      {#if data.like || data.noLike}
        <div class="tile" data-tile="like">
          <div class="tile-headrow">
            <HeadingAnchor id="vs-like-coffees" level={2} class="stat-label tile-head">Vs like coffees</HeadingAnchor>
            <SeeDetails what="Vs like coffees" tip={likeTip}>
              {#if data.like}
                {@const l = data.like}
                <p class="text-muted like-line">Compared with {data.coffee.decaf ? '' : 'caffeinated '}{l.label}: all time, <span class="setting-name">{lower(DIAL_LABEL[v.dial ?? 'dialed'])}</span>, <span class="setting-name">{lower(RATINGS_LABEL[v.ratings ?? 'current'])}</span>.{#if explicit}{' '}<a href="{home}/coffees/{data.coffee.slug}" data-sveltekit-reset="false">Back to defaults</a>{/if}</p>
              {:else if data.noLike}
                {@const n = data.noLike}
                <p class="text-muted like-line like-none">{n.why}
                  {#if n.fix}<a href="?{insightsParams(n.fix)}" data-sveltekit-reset="false">Compare with {fixText(n.fix)}</a>{/if}
                  {#if explicit}<a href="{home}/coffees/{data.coffee.slug}" data-sveltekit-reset="false">Back to defaults</a>{/if}</p>
              {/if}
            </SeeDetails>
          </div>
          {#if data.like}
            {@const l = data.like}
            <div class="tile-main">
              <span class="tile-big">{average(l.score)}</span>
              <span class="tile-side"><span class="ell"><b class={deltaInk(l.gap)}>{gap(l.gap)}</b> vs {average(l.groupMean)}</span></span>
            </div>
            <div class="tile-detail rows"><span>{l.place}</span><span class:sample-warn={l.sample.small}>{#if l.sample.small}<Icon name="warning" /> {chipLabel(l.sample)}{/if}</span></div>
          {:else if data.noLike}
            <div class="tile-main"><span class="tile-big">—</span></div>
            <div class="tile-detail">{data.noLike.why}</div>
          {/if}
        </div>
      {/if}
    </div>
    </div>
    {/if}

    <div class="text-muted detail-foot">
      <div class="foot-line">
        Added: {formatDate(data.coffee.created_at)} · Updated: <Stamp iso={data.coffee.updated_at} minute />
        {#if data.beanConqueror}
          · BQ: <CoffeeName name={data.beanConqueror.name} />{data.beanConqueror.portions > 1 ? ` (split into ${data.beanConqueror.portions} for freezing)` : ''} · Brews: {data.beanConqueror.brewCount}
          {#if data.canEdit}
            · <form class="unlink-form" method="POST" action="?/unlinkBeanConqueror" use:enhance={unlinking}><button class="unlink" type="submit">Unlink</button></form>
          {/if}
        {/if}
      </div>
      {#if data.coffee.bean_base_id || data.credit}
        <div class="foot-line">
          {#if data.coffee.bean_base_id}Source: <a href="https://www.loffeelabs.com" target="_blank" rel="noopener noreferrer">Loffee Labs Bean Base</a>{/if}
          {#if data.coffee.bean_base_id && data.credit} · {/if}
          {#if data.credit}<span class="image-credit">Image: <LeavingLink go="{home}/coffees/{data.coffee.slug}/go?to=credit" which="credit" leave={data.leaving.credit}>{data.credit.label}</LeavingLink></span>{/if}
        </div>
      {/if}
    </div>
    {#if data.beanConqueror && form && 'unlinkError' in form}
      <p class="badge badge-urgent">{form.unlinkError}</p>
    {/if}
  </article>
</div></div>

{#if moreOpen && moreBtn && folded}
  <FloatTip id="notes-more" anchor={moreBtn} reveal onclose={() => (moreOpen = false)} tip={{ title: 'More tasting notes', lines: notes.slice(notes.length - folded) }} />
{/if}

{#if data.canEdit && editMode}
  <CoffeeEditModal
    bind:this={modalRef}
    mode="edit"
    coffee={formCoffee}
    formProps={{ ...formProps, rating: data.rating?.form }}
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
    formProps={{ ...formProps, rating: data.rating?.form && { ...data.rating.form, value: '', comment: '' } }}
    formError={form?.error ?? null}
    oncancel={() => (clonePrefillData = null)}
    onsuccess={cloneCreated}
  >
    {#snippet title()}{adding ? 'Add coffee' : 'Clone '}{#if !adding}<CoffeeName name={data.coffee.coffee_name} />{/if}{/snippet}
  </CoffeeEditModal>
{/if}

<AddedToast bind:slug={addedSlug} undo={undoAdded} />

<style>
  /* One column, one width: the card is the QR tile's width (--bq-box) plus its padding; the coffee row, tile and button take it all.
     On phones the card shrinks to the screen and everything follows. */
  .bq-import { display: grid; gap: var(--space-3); justify-items: stretch; width: min(100%, calc(var(--bq-box) + 2 * var(--space-5) + 2px)); }
  /* The focused dialog gets an accent border, not the browser's outline (the +2px above is this border). */
  .bq-import, .bq-import:focus, .bq-import:focus-visible { outline: none; border: 1px solid color-mix(in srgb, var(--color-accent) 60%, var(--color-border)); box-shadow: 0 12px 36px rgb(0 0 0 / .28); }
  .bq-coffee { display: flex; align-items: center; gap: var(--space-3); min-width: 0; }
  .bq-thumb { flex: none; width: 48px; height: 48px; border-radius: var(--radius); overflow: hidden; background: var(--color-border); }
  .bq-thumb img { display: block; width: 100%; height: 100%; object-fit: contain; }
  .bq-coffee-text { display: grid; min-width: 0; overflow-wrap: anywhere; }
  .bq-qr-tile { box-sizing: border-box; padding: 12px; background: #fff; border: 1px solid var(--color-border); border-radius: var(--radius); }
  .bq-qr-tile img { display: block; width: 100%; height: auto; aspect-ratio: 1; image-rendering: pixelated; }
  .bq-help { margin: 0; text-align: center; text-wrap: balance; }
  .bq-open { margin: 0; text-align: center; }
  .modal-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
  .modal-head h2 { margin: 0; }
  .modal-head .button { margin: 0; min-width: 44px; }

  /* Desktop width: the page is as wide as the toolbar's natural one-line width (capped at the site width, floored so a short visitor
     toolbar still fits the tiles). Everything else has `contain: inline-size`, so it never widens the page: the tiles fill that
     width and their content wraps and clamps. The outer box measures the room for the toolbar's wrap rules below. */
  .coffee-outer {
    container-type: inline-size;
  }
  .coffee-wrap {
    width: max-content;
    max-width: 100%;
    min-width: min(100%, 56rem);
  }
  .coffee-wrap :global(.detail-top),
  .coffee-page > :not(.page-actions) {
    contain: inline-size;
  }
  .coffee-page {
    display: grid;
    gap: var(--space-3);
    min-width: 0;
  }

  /* Banner: the photo's backdrop fill behind the whole photo (contain, never cropped), right-pinned on desktop; a fade from the
     image's dark color (--dark, black without one) on the left into the fill behind the text. Phones: the photo on top, the text in
     a band fading from the fill (top) to the dark color (bottom, where the text is). */
  .banner {
    position: relative;
    isolation: isolate;
    display: flex;
    min-height: 220px;
    border-radius: var(--radius);
    overflow: hidden;
    color: #fff;
    text-shadow: 0 1px 2px rgb(0 0 0 / 0.5);
    background-color: color-mix(in srgb, var(--color-accent) 55%, black);
    box-shadow: var(--shadow);
  }
  .no-photo::after {
    display: none;
  }
  /* No photo: the text block sets the height. */
  .no-photo {
    min-height: 0;
  }
  .no-photo .banner-text {
    padding-block: var(--space-5);
  }
  .banner-photo {
    position: absolute;
    top: 0;
    right: 0;
    height: 100%;
    max-width: 55%;
    object-fit: contain;
    z-index: -1;
  }
  .banner::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 0;
    background: linear-gradient(to right, var(--dark) 0, var(--dark) 30%, transparent 80%);
    pointer-events: none;
  }
  .banner-text {
    position: relative;
    z-index: 1;
    align-self: flex-end;
    max-width: 62%;
    min-width: 0;
    padding: var(--space-4) var(--space-5);
  }
  .banner-roaster {
    margin: 0;
    font-size: 0.9rem;
  }
  .banner-roaster :global(a) {
    color: inherit;
    text-decoration: underline;
  }
  .banner h1 {
    margin: var(--space-1) 0 0;
    font-size: 1.6rem;
    overflow-wrap: anywhere;
  }
  /* White text on a dark pill whatever the status; the status color rides on the border. */
  .banner h1 .badge {
    margin-left: var(--space-1);
    text-shadow: none;
    color: #fff;
    background: rgb(15 10 6 / 0.55);
    border: 1px solid rgb(255 255 255 / 0.55);
  }
  .banner h1 .badge-warm { border-color: var(--color-warm); }
  .banner h1 .badge-fresh { border-color: var(--color-fresh); }
  .banner h1 .badge-frozen { border-color: var(--color-frozen); }
  .banner h1 .badge-decaf { border-color: var(--color-decaf); }
  .notes {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    list-style: none;
    margin: var(--space-2) 0 0;
    padding: 0;
  }
  /* Before the script has measured (server render, no script): at most two lines of chips, so nothing jumps when it runs. */
  .notes:not([data-fit]) {
    max-height: calc(2 * (0.8rem * 1.4 + 0.1rem + 2px) + var(--space-1));
    overflow: hidden;
  }
  .notes li[hidden] {
    display: none;
  }
  .notes li {
    padding: 0.05rem 0.6rem;
    border-radius: 999px;
    font-size: 0.8rem;
    line-height: 1.4;
    text-shadow: none;
    background: rgb(255 255 255 / 0.16);
    border: 1px solid rgb(255 255 255 / 0.3);
  }
  .notes li.more {
    padding: 0;
    background: rgb(255 255 255 / 0.28);
  }
  .notes .more button {
    position: relative;
    margin: 0;
    padding: 0.05rem 0.6rem;
    border: 0;
    border-radius: 999px;
    background: none;
    font: inherit;
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .notes li.more,
  .notes .more button {
    white-space: nowrap;
  }
  @media (max-width: 640px) {
    .coffee-wrap {
      width: auto;
      min-width: 0;
    }
    /* A 44px tap target; the extra height is pulled back so the chip keeps its size. */
    .notes .more button {
      display: inline-flex;
      align-items: center;
      min-height: 44px;
      margin-block: -12px;
    }
    .banner {
      flex-direction: column;
    }
    .banner::after {
      display: none;
    }
    .banner-photo {
      position: relative;
      width: 100%;
      max-width: none;
      height: 220px;
    }
    .banner-text {
      align-self: stretch;
      max-width: none;
      padding: var(--space-5) var(--space-3) var(--space-3);
      background: linear-gradient(to bottom, var(--fill) 0, var(--dark) var(--space-5));
    }
    .no-photo .banner-text {
      padding-top: var(--space-3);
      background: none;
    }
    .banner h1 {
      font-size: 1.25rem;
    }
  }

  /* Action row (the spec's toolbar): one bordered row of clusters: Brew now | Open Freeze Archive Delete | Edit Clone Add | Import ...
     Phones: an inverted pyramid on a 12-column grid, 44px tall: status 4 / Edit Clone Add 3 / Import + Brew now 2 (visitor with Copy:
     Import | Copy, then Brew now full width). */
  .page-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    background: var(--color-surface);
  }
  .page-actions :global(.button:not(:where(dialog .button))) {
    margin: 0;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
    min-height: 2.5rem;
  }
  .page-actions :global(.button .icon) {
    width: 1.05rem;
    height: 1.05rem;
    flex: none;
  }
  .detail-status,
  .detail-status :global(.action-stack) {
    display: contents;
  }
  .tb-group,
  .detail-status :global(.action-row) {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }
  .tb-edit,
  .tb-import,
  .detail-status :global(.action-row) {
    border-left: 1px solid var(--color-border);
    padding-left: var(--space-2);
    margin-left: var(--space-1);
  }
  /* Where the row may wrap (the whole row needs ~900px), a divider could start a line: no dividers there. */
  @container (max-width: 960px) {
    .tb-edit,
    .tb-import,
    .detail-status :global(.action-row) {
      border-left: 0;
      padding-left: 0;
      margin-left: var(--space-2);
    }
  }
  @media (max-width: 640px) {
    .page-actions {
      display: grid;
      grid-template-columns: repeat(12, minmax(0, 1fr));
      gap: var(--space-2);
    }
    .page-actions :global(.button:not(:where(dialog .button))) {
      min-height: 44px;
      grid-column: span 6;
      padding: var(--space-2) var(--space-1);
    }
    .tb-group,
    .detail-status :global(.action-row) {
      display: contents;
    }
    .tb-edit,
    .tb-import,
    .detail-status :global(.action-row) {
      border: 0;
      padding: 0;
      margin: 0;
    }
    /* Row 1: Open Freeze Archive Delete (icon over label, so "Unarchive" never touches its neighbor); row 2: Edit Clone Add coffee;
       row 3: Import into BQ | Brew now (Copy to my account joins Import's row; Brew now then takes its own). */
    .detail-status :global(.button) {
      order: 1;
      grid-column: span 3;
      flex-direction: column;
      padding: 0.2rem 0.15rem;
      font-size: 0.75rem;
      line-height: 1.15;
      gap: 0.1rem;
      min-width: 0;
    }
    .page-actions .detail-edit,
    .page-actions .detail-clone,
    .page-actions .detail-add {
      order: 2;
      grid-column: span 4;
    }
    .detail-import { order: 3; }
    .page-actions :global(.detail-copy) { order: 4; }
    .tb-brew { order: 5; }
    .page-actions.has-copy .tb-brew { grid-column: 1 / -1; }
  }

  /* Summary tiles, in the /stats tile anatomy: a header, one hero value (with up to 2 short lines beside it), an optional bar and a
     detail slot of exactly 2 lines that starts at its top, clamps with "…" and has its full text in a tooltip. Every tile keeps the
     same slots, so values, bars and details line up across a row. Tiles never set the page width (the toolbar does). How many fit a
     row follows the width of this box, not the screen: 3 across (a 6-column grid, a tile spans 2), then 2 per row below an 800px box, also
     on phones. Row 1 (above Origin): At a glance, Bag, Freshness; row 2 (below Timeline): Rating, Favorite grind, Best brew, Vs like coffees (those that exist). */
  .tiles-box {
    container-type: inline-size;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: var(--space-3);
  }
  /* Row 1 (At a glance, Bag, Freshness): 3 tiles of 2 columns. Row 2 (Rating, Favorite grind, Best brew, Vs like coffees): whichever exist share
     the width equally (--cols columns), so a row never has a gap. The tile rules below reach RatingTile.svelte too. */
  .tiles > :global(.tile) {
    grid-column: span 2;
  }
  .tiles.second {
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
  }
  .tiles.second > :global(.tile) {
    grid-column: auto;
  }
  .tiles :global(.tile) {
    display: flex;
    flex-direction: column;
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    background: var(--color-surface);
    box-shadow: var(--shadow);
    min-width: 0;
  }
  /* The header: one size and one gap under it on every tile. */
  .tiles :global(.tile > .tile-head) {
    margin: 0 0 var(--space-2);
    font-family: var(--font-sans);
    font-size: 0.72rem;
    font-weight: 400;
    line-height: 1.2;
  }
  .tiles :global(.tile-main) {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: 2.7rem;
  }
  .tiles :global(.tile-big) {
    flex: none;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-display);
    font-size: 1.9rem;
    font-weight: 600;
    line-height: 1.25;
  }
  .tiles :global(.tile-side) {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    font-size: 0.85rem;
    line-height: 1.3;
    color: var(--color-text-muted);
  }
  .tiles :global(.tile-side > .ell) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tiles :global(.tile-side b:not(.ink-better):not(.ink-worse)) {
    color: var(--color-text);
    font-weight: 600;
  }
  .tiles :global(.tile-detail) {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    height: 2.6em;
    margin-top: auto;
    font-size: 0.8rem;
    line-height: 1.3;
    color: var(--color-text-muted);
    overflow-wrap: anywhere;
  }
  /* Bag: grams left on line 1, the subscription (a link) alone on line 2, one line with "…" and the full name in the tooltip. */
  .tiles .bag-detail {
    display: flex;
    flex-direction: column;
  }
  .tiles .bag-detail > * {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub-line {
    display: flex;
    align-items: center;
    gap: 0.3em;
  }
  .sub-line :global(.icon) {
    flex: none;
    width: 1em;
    height: 1em;
  }
  .sub-link {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* Header row of a tile with a "See details" link on its right: same height as a plain header. */
  .tiles :global(.tile-headrow) {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    margin: 0 0 var(--space-2);
  }
  .tiles :global(.tile-headrow > .tile-head) {
    margin: 0;
    min-width: 0;
    font-family: var(--font-sans);
    font-size: 0.72rem;
    font-weight: 400;
    line-height: 1.2;
    color: var(--color-text-muted);
  }
  /* A detail of separate rows (grinder, then dripper): each ellipsizes alone, so the slot stays 2 lines. */
  .tiles .tile-detail.rows {
    display: grid;
    grid-auto-rows: 1.3em;
    align-content: start;
  }
  .tiles .tile-detail.rows > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The small-sample note in the site's caution amber (--chip-text: 4.8:1 light, 9.0:1 dark). */
  .sample-warn {
    color: var(--chip-text);
  }
  .tiles .tile-detail.rows :global(.icon) {
    width: 1em;
    height: 1em;
    vertical-align: -0.12em;
  }
  /* At a glance: an icon, a label over its value, per line; the lines are centered in the tile. */
  .glance {
    display: grid;
    flex: 1;
    align-content: space-evenly;
    gap: var(--space-2);
    margin: 0;
    font-size: 0.9rem;
  }
  .glance div {
    display: grid;
    grid-template-columns: 1.1rem minmax(0, 1fr);
    align-items: center;
    gap: 0 var(--space-2);
  }
  .glance :global(.icon) {
    grid-row: span 2;
    width: 1.1rem;
    height: 1.1rem;
    color: var(--color-accent);
  }
  .glance dt {
    font-size: 0.75rem;
    line-height: 1.2;
    color: var(--color-text-muted);
  }
  .glance dd {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 var(--space-1);
    margin: 0;
    overflow-wrap: break-word;
    line-height: 1.3;
  }
  /* Roast level: five steps, light to dark; the steps up to this roast are filled. */
  .roast-meter {
    display: inline-flex;
    flex: none;
    flex-wrap: nowrap;
    gap: 2px;
  }
  .roast-meter i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    border: 1px solid var(--roast);
    box-sizing: border-box;
  }
  .roast-meter i.on {
    background: var(--roast);
  }

  /* Four across at their narrowest, a long header wraps beside "See details": every header keeps 2 lines, so the numbers stay level. */
  @container (min-width: 801px) and (max-width: 960px) {
    .tiles.four :global(.tile-headrow) {
      min-height: calc(2 * 0.72rem * 1.2);
    }
  }
  @container (max-width: 800px) {
    .tiles,
    .tiles.second {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .tiles > :global(.tile) {
      grid-column: auto;
    }
    /* An odd tile out takes the whole row. */
    .tiles > :global(.tile:last-child:nth-child(odd)) {
      grid-column: 1 / -1;
    }
  }
  @container (max-width: 640px) {
    .tiles {
      gap: var(--space-2);
    }
    .tiles :global(.tile) {
      padding: var(--space-3) var(--space-3);
    }
    /* A long header wraps beside "See details" on a phone: every such header keeps room for 2 lines, so the row's values stay level. */
    .tiles :global(.tile-headrow) {
      min-height: calc(2 * 0.72rem * 1.2);
    }
    .tiles :global(.tile-main) {
      flex-direction: column;
      align-items: flex-start;
      gap: var(--space-1);
      min-height: 4.6rem;
    }
    /* The rating tile's side lines fill the stacked area: every tile gets the same space under it, so details stay level. */
    .coffee-page.rated .tiles :global(.tile-main) {
      margin-bottom: var(--space-1);
    }
    .tiles :global(.tile-big) {
      font-size: 1.75rem;
    }
  }
  /* Origin and Timeline: cards of a field grid (4 columns, 2 on phones), every field one cell: labels share a row's top, long values wrap in their cell. */
  .info-card {
    position: relative;
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    background: var(--color-surface);
    box-shadow: var(--shadow);
  }
  .info-card :global(h2) {
    margin: 0 0 var(--space-3);
  }
  .info-card .stat-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--space-3) var(--space-4);
    align-items: start;
  }
  .like-line {
    margin: 0;
    font-size: 0.85rem;
    overflow-wrap: break-word;
  }
  .like-none :global(a) {
    margin-left: var(--space-2);
  }
  @media (max-width: 640px) {
    .info-card .stat-grid {
      grid-template-columns: 1fr 1fr;
    }
  }

  .detail-foot {
    display: grid;
    gap: var(--space-1);
    margin: 0;
    font-size: 0.8rem;
  }
  .foot-line {
    margin: 0;
  }
  .detail-foot .image-credit {
    overflow-wrap: anywhere;
  }
  /* "See coffee" links in the Favorite grind tip: one row each. */
  .see-coffee {
    display: block;
    margin-top: 0.35rem;
    color: var(--color-accent);
  }
  .unlink-form {
    display: inline;
  }
  /* Unlink: a text link that submits its form. */
  .unlink {
    margin: -14px -8px;
    padding: 14px 8px; /* a 44px hit area (rule 4); the negative margin keeps the line height */
    border: 0;
    background: none;
    font: inherit;
    color: var(--color-accent);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
</style>
