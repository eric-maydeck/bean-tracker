<script lang="ts">
  import { page } from '$app/state';
  import { usd } from '#lib/money.ts';
  import { amountAfterPlanChange, costAfterPlanChange, type CostMemo, type SubscriptionOption } from '#lib/planBagCost.ts';
  import { onMount, tick } from 'svelte';
  import ImageSuggest from './ImageSuggest.svelte';
  import RatingInput from './RatingInput.svelte';
  import { COMMENT_COUNT_FROM, COMMENT_MAX, sameNumber, scaleKey, type RatingField } from '#lib/rating.ts';
  import BeanBaseSearch, { CREDIT_URL } from './BeanBaseSearch.svelte';
  import type { BeanCard } from '#lib/server/beanBase.ts';
  import { enhance } from '$app/forms';
  import type { CoffeeRow } from '#lib/types.ts';
  import { COFFEE_ORIGIN_LABELS, type CoffeeOriginField } from '#lib/types.ts';
  import type { RoastLevelRow } from '#lib/types.ts';
  import { clonePrefill, mergeStagedCoffee, ownRoastLevel, stagedRating, stagedRoasterDefault, stagedRoasterWebsite } from '#lib/pendingChanges.ts';
  import { pickCandidate, type Candidate, type SuggestResponse } from '#lib/imageSuggest.ts';
  import { roasterDefaultFor } from '#lib/coffeeImage.ts';
  import { backdrop } from '#lib/imageBackdrop.ts';
  import { formatDate } from '#lib/formatDate.ts';
  import { afterFailedFill, suggestRest, canReplaceRest, fieldsChanged, formLevelOptions, pickedRoast, type RestHistoryRow, type RestSuggestion } from '#lib/coffeeFormFill.ts';
  import StandardsDialog from './StandardsDialog.svelte';
  import { CHECKED_FIELDS, needsDialog, resolve, type Decision, type StdRow } from '#lib/standardsDialog.ts';
  import { toParams } from '#lib/coffeeViewState.ts';
  const home = $derived(page.data.home);

  let {
    coffee = null,
    prefill = null,
    roastLevels,
    roasters = [],
    roasterImages = {},
    origins = [],
    processingMethods = [],
    restHistory = [],
    subscriptions = null,
    rating = null,
    formError = null,
    beanConquerorId = null,
    stage = null,
    oncancel = null,
    onsuccess = null,
    onstage = null,
    onclone = null,
    showSubmit = true,
    showClone = true,
    cloned = false,
    submitLabel = null,
    actions = null
  }: {
    coffee?: CoffeeRow | null;
    prefill?: Partial<CoffeeRow> | null;
    roastLevels: RoastLevelRow[];
    roasters?: string[];
    // Roaster → default image (getRoasterImages): the "Roaster default" preview.
    roasterImages?: Record<string, string>;
    origins?: string[];
    processingMethods?: string[];
    restHistory?: RestHistoryRow[];
    // Admin edit, Add and Clone (not the list's inline edit): the plans this bag can be linked to.
    subscriptions?: SubscriptionOption[] | null;
    // The owner's Rating group (with site ratings on); absent or null shows none. Add and Clone pass it blank.
    rating?: RatingField | null;
    formError?: string | null;
    // The BQ review page's Create: the bean to link once the coffee exists.
    beanConquerorId?: string | null;
    // Creating from a bag on the review page: the stage it starts in.
    stage?: 'backlog' | 'open' | 'archive' | null;
    oncancel?: (() => void) | null;
    onsuccess?: (() => void) | null;
    onstage?: ((fields: Record<string, string>) => void) | null;
    onclone?: ((prefill: Partial<CoffeeRow>) => void) | null;
    // Detail page's "Save changes" now stages via applyPendingEdits()
    // (requestSubmit() with no args, so no visible submit button is
    // needed) — this hides the redundant per-field Update button there.
    showSubmit?: boolean;
    // The detail page already has its own toolbar Clone button (which
    // clones the committed/staged coffee); this form's own Clone (which
    // clones whatever's currently typed, including unstaged edits) would be
    // a second, redundant Clone control there — hidden by passing false.
    showClone?: boolean;
    // A clone's prefilled values count as already checked (only changes are asked about); a plain add, even one
    // prefilled from BQ triage, checks every value it holds.
    cloned?: boolean;
    // Setup wizard: the add button's label, and extra buttons in the same action row.
    submitLabel?: string | null;
    actions?: import('svelte').Snippet | null;
  } = $props();

  let formEl: HTMLFormElement;
  // What was stored when the form opened. Only a field that differs from it gets a name, so it is the only one posted or
  // staged: an untouched one never overwrites a newer value saved elsewhere.
  const opened = { value: rating?.value ?? '', comment: rating?.comment ?? '' };
  // A staged change wins over the stored value.
  const staged = stagedRating(coffee);
  let ratingValue = $state(staged?.value ?? rating?.value ?? '');
  let ratingComment = $state(staged?.comment ?? rating?.comment ?? '');
  let ratingError = $state<string | null>(null);
  const valueChanged = $derived(!sameNumber(ratingValue, opened.value));
  const commentChanged = $derived(ratingComment.trim() !== opened.comment);
  // A maximum off the step grid has no native step check, so RatingInput's message blocks the submit.
  $effect(() => {
    formEl.querySelector<HTMLInputElement>('.rating-group input[type=number]')?.setCustomValidity(ratingError ?? '');
  });
  // The standards dialog (#76): one open at a time; `done` settles the awaiting check (null = Cancel).
  type Answer = { values: Record<string, string>; decisions: Record<string, Decision> } | null;
  let dialog = $state<{ rows: StdRow[]; done: (r: Answer) => void } | null>(null);
  // Settles any dialog still open first, so no earlier check is left waiting forever.
  const ask = (rows: StdRow[]) => {
    finish(null);
    return new Promise<Answer>((done) => (dialog = { rows, done }));
  };
  function finish(r: Answer) {
    const d = dialog;
    dialog = null;
    d?.done(r);
  }
  const roasterLink = (name: string) => `${home}/coffees?${toParams({ status: ['all'], filters: [{ column: 'roaster', mode: 'any', values: [name] }] })}`;
  async function standardize(body: object): Promise<StdRow[] | null> {
    try {
      const res = await fetch(`${home}/api/coffees/standardize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return res.ok ? ((await res.json()).rows as StdRow[]) : null;
    } catch {
      return null;
    }
  }
  let slugInput: HTMLInputElement;

  // Locked by default so a rename never happens by accident — the slug is
  // the coffee's URL, and every old slug it leaves behind becomes a
  // permanent redirect. Captured once (not reactive to `coffee` changing
  // later), matching "the value it had when the form rendered".
  let slugLocked = $state(true);
  const initialSlug = coffee?.slug ?? '';

  // The level name the untouched select shows, posted so that a rename or a half-step switch made meanwhile is not read
  // as a new pick. It follows the data as the select does, so a reload moves both.
  const openedLevel = $derived(ownRoastLevel(coffee) ?? prefill?.roast_level ?? '');
  // A level picked here (by hand or a fill) stays selected when a data reload moves the coffee's own.
  const currentLevel = $derived(coffee?.roast_level ?? prefill?.roast_level);
  let pickedLevel = $state<string | null>(null);
  const keepPick = (value: string) => (pickedLevel = value === (currentLevel ?? '') ? null : value);
  // A picked or staged level may have been renamed away since; a BQ prefill's unknown name still falls to blank.
  const heldLevel = $derived(pickedLevel ?? coffee?.roast_level);

  type FillVariant = { label: string; grams: number | null; costUsd: number | null; originalPrice: string | null };

  let filling = $state(false);
  let fillError = $state<string | null>(null);
  let fillNotes = $state<string[]>([]);
  // Set by a fill that matched Bean Base; a fill without a match leaves the saved id alone.
  let beanBaseId = $state(String((coffee?.bean_base_id ?? prefill?.bean_base_id) ?? ''));
  let beanBaseCredit = $state<string | null>(null);
  let fillVariants = $state<FillVariant[]>([]);
  let selectedVariant = $state<number | null>(null);

  // Plain let: only read on the next failure, never rendered.
  let lastFilledUrl: string | null = null;
  let unsavedUrl = $state<string | null>(null);
  let previewSrc = $state<string | null>(null);
  let previewFailed = $state(false);
  // Backdrop per previewed URL (POST /api/coffees/image-fill). Keyed by URL, so
  // a reply that lands after the URL changed is stored under its own URL and
  // never shown behind another image. Non-http URLs (data:) aren't sent.
  let fills = $state<Record<string, string>>({});
  const requested = new Set<string>();
  async function loadFill(url: string) {
    if (!/^https?:\/\//i.test(url) || requested.has(url)) return;
    requested.add(url);
    const res = await fetch(`${home}/api/coffees/image-fill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    }).catch(() => null);
    const data = res?.ok ? await res.json().catch(() => null) : null;
    if (typeof data?.fill === 'string') fills[url] = data.fill;
  }
  // Live copies of the two fields the roaster-default button and preview read.
  let roasterValue = $state((coffee?.roaster ?? prefill?.roaster) ?? '');
  let imageValue = $state((coffee?.image_url ?? prefill?.image_url) ?? '');
  let nameValue = $state((coffee?.coffee_name ?? prefill?.coffee_name) ?? '');
  // "Set as roaster default" is a form field like any other (hidden input
  // below): staged, dirty-checked, saved and discarded with the rest. Read back
  // from a staged merge so a re-rendered form keeps the mark.
  let setRoasterDefault = $state(stagedRoasterDefault(coffee));
  const canSetDefault = $derived(roasterValue.trim() !== '' && imageValue.trim() !== '');
  const defaultPreview = $derived(imageValue.trim() ? null : roasterDefaultFor(roasterImages, roasterValue));

  // Image Suggest (shared ImageSuggest.svelte). roasterWebsite is a staged form field (hidden input).
  let roasterWebsite = $state(stagedRoasterWebsite(coffee));
  // The page the image came from (credit under the image): set by a Suggest pick or Fill from URL,
  // cleared when the image is typed over or discarded. A hidden field, staged like the rest.
  let imageSource = $state((coffee?.image_source_url ?? prefill?.image_source_url) ?? '');
  const canSuggest = $derived(roasterValue.trim() !== '' && nameValue.trim() !== '');

  // The coffee being matched, as typed at the moment Suggest is pressed.
  // Two lines: roaster · coffee name, then processing · roast date; empty parts
  // (and an empty line) are left out.
  function suggestMatching(): string[] {
    const date = fieldValue('roast_date');
    const line = (parts: string[]) => parts.map((x) => x.trim()).filter(Boolean).join(' · ');
    return [
      line([fieldValue('roaster'), fieldValue('coffee_name')]),
      line([fieldValue('processing'), date && `Roasted ${formatDate(date)}`])
    ].filter(Boolean);
  }

  function pick(c: Candidate, r: SuggestResponse) {
    // A site staged by "change" counts as stored: only "change" replaces a site.
    const p = pickCandidate(c, fieldValue('product_url'), r.storedSite ?? (roasterWebsite || null), fieldValue('roaster'));
    setField('image_url', p.image_url);
    imageSource = p.image_source_url;
    if (p.product_url) setField('product_url', p.product_url);
    // A pick never clears a site already staged (e.g. by "change").
    roasterWebsite = p.roaster_website ?? roasterWebsite;
    showPreview(p.image_url);
  }

  // A picked Loffee Labs bean: the same check and dialog as Fill from URL, then (only if approved) its credit and
  // id; with no product page typed, the bean's own link becomes it and that page is read like Fill from page.
  async function pickBeanBase(card: BeanCard) {
    const incoming = Object.fromEntries(Object.entries(card.fields).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)]));
    if (!(await reviewIncoming(incoming))) return;
    beanBaseId = card.id;
    fillNotes = [`Filled ${Object.keys(incoming).length} fields`];
    beanBaseCredit = Object.keys(incoming).length ? CREDIT_URL : null;
    if (!fieldValue('product_url').trim() && card.link) {
      setField('product_url', card.link);
      await fillFromPage();
    }
  }

  function syncImageFields() {
    roasterValue = fieldValue('roaster');
    imageValue = fieldValue('image_url');
    nameValue = fieldValue('coffee_name');
    // No image, no mark: retyping one must not silently re-arm it.
    if (!imageValue.trim()) setRoasterDefault = false;
  }

  let lastRest: RestSuggestion | null = null;
  let restNote = $state<string | null>(null);

  function setField(name: string, value: string | number) {
    const el = formEl.elements.namedItem(name);
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) el.value = String(value);
    if (name === 'roast_level') keepPick(String(value));
    if (name === 'roaster' || name === 'image_url' || name === 'coffee_name') syncImageFields();
  }

  // Only on a user change of the select, never on load: an existing bag's cost stays put.
  // A plan fills the cost (price / bags) and the amount (grams per bag); None puts back what each box held
  // before the first plan fill (see costAfterPlanChange / amountAfterPlanChange).
  let costMemo: CostMemo | null = null;
  let amountMemo: CostMemo | null = null;
  function fillFromPlan(e: Event) {
    const plan = subscriptions?.find((p) => String(p.id) === (e.currentTarget as HTMLSelectElement).value) ?? null;
    const c = costAfterPlanChange(costMemo, fieldValue('cost'), plan);
    costMemo = c.memo;
    if (c.cost != null) setField('cost', c.cost);
    const a = amountAfterPlanChange(amountMemo, fieldValue('amount_g'), plan);
    amountMemo = a.memo;
    if (a.amount != null) setField('amount_g', a.amount);
  }

  // Choosing Blend fills a blank Origin with "Blend"; going back removes only that fill. A typed value always stays.
  let originAutoFilled = false;
  function typeChanged(e: Event) {
    const blend = (e.currentTarget as HTMLSelectElement).value === '1';
    if (blend && !fieldValue('origin').trim()) {
      setField('origin', 'Blend');
      originAutoFilled = true;
    } else if (!blend && originAutoFilled) {
      if (fieldValue('origin') === 'Blend') setField('origin', '');
      originAutoFilled = false;
    }
  }

  function fieldValue(name: string): string {
    const el = formEl.elements.namedItem(name);
    return el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? el.value : '';
  }

  // Shared by every caller that needs the form's fields as a plain object:
  // the use:enhance handler below (staged submit), cloneCurrent, and
  // applyPendingEdits' dirty check.
  function fieldsFrom(formData: FormData): Record<string, string> {
    const fields: Record<string, string> = {};
    for (const [key, value] of formData.entries()) {
      if (typeof value === 'string') fields[key] = value;
    }
    // "4.0" over "4" is no change.
    if (fields.rating) fields.rating = String(Number(fields.rating));
    return fields;
  }

  function captureFields(): Record<string, string> {
    return fieldsFrom(new FormData(formEl));
  }

  // The values the standards check last covered (fill or save); starts as what the form held on mount.
  // Save checks only fields that differ from this, so a stored value never prompts and an answer isn't asked twice.
  let lastChecked: Record<string, string> = {};

  // Checks the typed values before a save. Writes the approved/proposed values into the form and resolves true,
  // or resolves false on Cancel (nothing was written). If the check itself fails the save goes ahead
  // (the server still formats the locked fields on write).
  async function checkForSave(): Promise<boolean> {
    const values = captureFields();
    const fields = Object.keys(values).filter((k) => values[k] !== lastChecked[k]);
    const rows = await standardize({ mode: 'save', values, fields });
    let resolved: Record<string, string> = {};
    if (rows?.length) {
      let decisions: Record<string, Decision> = {};
      if (needsDialog(rows)) {
        const r = await ask(rows);
        if (!r) return false;
        decisions = r.decisions;
      }
      resolved = resolve(rows, decisions);
      for (const [k, v] of Object.entries(resolved)) setField(k, v);
    }
    // What was actually checked and sent, not the form as it is after the awaits. A failed check leaves it alone.
    if (rows) lastChecked = { ...values, ...resolved };
    return true;
  }

  // Public entry point (also used by the pick-a-Loffee-Labs-bean flow, #85): runs the fill-mode check on
  // `incoming` (field -> value, strings) and, after the dialog if any, writes the values into the form.
  // Blank form fields take incoming values silently. Resolves false on Cancel or if the check fails (form untouched).
  export async function reviewIncoming(incoming: Record<string, string>): Promise<boolean> {
    const rows = await standardize({ mode: 'fill', values: captureFields(), incoming });
    if (!rows) {
      fillError = "Couldn't check the values against the data standards";
      return false;
    }
    let decisions: Record<string, Decision> = {};
    if (needsDialog(rows)) {
      const r = await ask(rows);
      if (!r) return false;
      decisions = r.decisions;
    }
    const resolved = resolve(rows, decisions);
    for (const [k, v] of Object.entries(incoming)) {
      if (k in resolved) setField(k, resolved[k]);
      // A checked field filled while blank had no row-level check (producer/farm split, region country):
      // left unchecked so Save reviews it (#87).
      else if (CHECKED_FIELDS.includes(k) && !fieldValue(k).trim()) { setField(k, v); continue; }
      else if (!CHECKED_FIELDS.includes(k)) setField(k, v);
      lastChecked[k] = fieldValue(k);
    }
    return true;
  }

  // Writes rest days only onto empty fields or the previous untouched
  // suggestion; a null suggestion clears only that previous suggestion.
  function offerRest(s: RestSuggestion | null) {
    if (!canReplaceRest(fieldValue('rest_days_low'), fieldValue('rest_days_high'), lastRest)) return;
    setField('rest_days_low', s?.low ?? '');
    setField('rest_days_high', s?.high ?? '');
    lastRest = s;
    restNote = s?.note || null;
  }

  const levelOptions = $derived(
    formLevelOptions(roastLevels, ownRoastLevel(coffee) ?? prefill?.roast_level, coffee?.roast_shown ?? prefill?.roast_shown)
  );

  function roastLevelChanged() {
    keepPick(fieldValue('roast_level'));
    const level = pickedRoast(levelOptions, fieldValue('roast_level'), coffee ?? prefill);
    offerRest(suggestRest(fieldValue('roaster').trim() || null, level, restHistory));
  }

  function showPreview(src: string) {
    previewSrc = src.trim() || null;
    previewFailed = false;
    if (previewSrc) loadFill(previewSrc);
  }

  $effect(() => {
    if (defaultPreview) loadFill(defaultPreview);
  });

  // "Original" is read at failure time, so it's the coffee's current value
  // including staged edits (in Edit mode `coffee` is the staged merge).
  function fillFailed(message: string, tried: string) {
    fillError = message;
    const { revertTo, offer } = afterFailedFill(tried, lastFilledUrl, (coffee?.product_url ?? prefill?.product_url) ?? '');
    setField('product_url', revertTo);
    unsavedUrl = offer;
  }

  async function fillFromPage() {
    const url = fieldValue('product_url').trim();
    fillError = null;
    unsavedUrl = null;
    if (!url) {
      fillError = 'Paste the product page URL first';
      return;
    }
    filling = true;
    try {
      const res = await fetch(`${home}/api/coffees/fill-from-url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error || !data.fields) {
        // SvelteKit's own errors (e.g. 401) come back as { message }.
        fillFailed(data.error ?? data.message ?? `Fill failed (HTTP ${res.status})`, url);
        return;
      }
      const { rest_days_low, rest_days_high, ...found } = data.fields;
      // Nothing below touches the form until the standards check (and its dialog) is approved; Cancel leaves it all as it was.
      const incoming = Object.fromEntries(Object.entries(found).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
      if (!(await reviewIncoming(incoming))) return;
      if (rest_days_low != null && rest_days_high != null) {
        offerRest({ low: rest_days_low, high: rest_days_high, note: data.restNote ?? '' });
      } else if (found.roast_level) {
        offerRest(null);
      }
      lastFilledUrl = url;
      if (data.fields.image_url) {
        imageSource = url;
        showPreview(data.fields.image_url);
      }
      fillNotes = data.notes;
      if (data.beanBase) beanBaseId = data.beanBase.id;
      beanBaseCredit = data.beanBase?.fields.length ? data.beanBase.url : null;
      fillVariants = data.variants;
      selectedVariant = data.selected;
    } catch {
      fillFailed("Couldn't reach the server", url);
    } finally {
      filling = false;
    }
  }

  function chooseVariant(i: number) {
    const v = fillVariants[i];
    selectedVariant = i;
    if (v.grams != null) setField('amount_g', v.grams);
    if (v.costUsd != null) setField('cost', v.costUsd);
  }

  // Clones what's currently typed (unsaved tweaks included), not the
  // saved row — captured the same way staged mode captures a submit.
  function cloneCurrent() {
    if (!coffee || !onclone) return;
    onclone(clonePrefill(mergeStagedCoffee(coffee, captureFields())));
  }

  // Staged mode's `action` attribute points at `?/save`, which no longer
  // exists as a server action now that staged editing intercepts the
  // submit client-side via use:enhance — a click in the narrow window
  // before hydration/enhance attaches would otherwise fall through to a
  // real native POST there and lose whatever was typed. Gating the submit
  // button on mount closes that window. Non-staged (create) submissions
  // deliberately skip this guard: `?/create` is a real action, so that
  // path still works with JS disabled entirely.
  let mounted = $state(false);
  // What the form held right after it rendered (or after it was last
  // staged) — applyPendingEdits' dirty check compares the live fields
  // against this rather than re-deriving it from props, so it stays
  // correct across `coffee` re-merging after a stage without needing its
  // own prop-tracking effect.
  let baselineFields: Record<string, string> | null = null;
  onMount(() => {
    mounted = true;
    baselineFields = captureFields();
    lastChecked = coffee || cloned ? { ...baselineFields } : {};
  });

  // Exposed so "Save changes" (list/detail pages) can apply THIS form's
  // pending edits first, exactly as clicking "Update" would (same check, same
  // onstage call via stageChecked). Two guards before that happens:
  // - Nothing to apply: the form is untouched since it rendered/was last
  //   staged, so skip it entirely rather than staging a no-op "update"
  //   with unchanged values on every save.
  // - Invalid: the browser's own constraint validation shows its usual UI;
  //   this returns false so the caller can stop before saving.
  // Async because the standards check may open a dialog: nothing is staged
  // until it is resolved, and this resolves false when it is cancelled. Callers must await it.
  export async function applyPendingEdits(): Promise<boolean> {
    // Unreadable text in the rating box reads as '', which would pass as unchanged.
    if (!ratingError && baselineFields && !fieldsChanged(captureFields(), baselineFields)) return true;
    if (!formEl.checkValidity()) {
      formEl.reportValidity();
      return false;
    }
    return stageChecked();
  }

  // The overlay's header buttons drive the form: Save submits it (validity, standards check, then create), and a Cancel
  // or Escape asks first when something was typed since it opened or was last staged.
  export function submit() {
    formEl.requestSubmit();
  }
  export function isDirty(): boolean {
    return !!baselineFields && fieldsChanged(captureFields(), baselineFields);
  }

  // Staged mode's submit: check, then hand the (possibly rewritten) fields to the parent.
  // One check at a time: a second call while one is running (or its dialog is open) resolves false.
  let checking = false;
  async function stageChecked(): Promise<boolean> {
    if (checking) return false;
    checking = true;
    try {
      if (!(await checkForSave())) return false;
      const fields = captureFields();
      baselineFields = fields;
      onstage?.(fields);
      return true;
    } finally {
      checking = false;
    }
  }

  // The second pass of a create submit: the check is done, let enhance post the form.
  let checked = false;
  async function submitChecked() {
    if (checking) return;
    checking = true;
    try {
      if (!(await checkForSave())) return;
      checked = true;
      formEl.requestSubmit(); // fires the submit event synchronously
      checked = false;
    } finally {
      checking = false;
    }
  }
</script>

<form
  bind:this={formEl}
  method="POST"
  action={coffee ? '?/save' : '?/create'}
  onreset={() => (ratingValue = ratingComment = '')}
  use:enhance={({ cancel }) => {
    if (!checked) {
      // Every submit runs the standards check first (it may open a dialog), so cancel
      // this one before any request is sent: use:enhance's own supported hook, which avoids
      // enhance's fetch and an onsubmit handler both firing. Staged mode then stages the
      // fields; create re-submits once the check is done (`checked` lets that one through).
      cancel();
      void (onstage ? stageChecked() : submitChecked());
      return;
    }
    return async ({ result, update }) => {
      await update({ navigate: false });
      if (result.type === 'success') {
        // The form may stay open and reset: whatever it holds next is unchecked again.
        lastChecked = cloned ? captureFields() : {};
        pickedLevel = null;
        onsuccess?.();
      }
    };
  }}
>
  {#if formError}
    <p class="badge badge-urgent">{formError}</p>
  {/if}
  {#if beanConquerorId}
    <input type="hidden" name="beanconqueror_id" value={beanConquerorId} />
  {/if}
  <input type="hidden" name="opened_roast_level" value={openedLevel} />
  <!-- A clone's exact number; the server takes it only while the level is still the one the form opened with. -->
  {#if !coffee && prefill?.roast_degrees != null}
    <input type="hidden" name="roast_degrees" value={prefill.roast_degrees} />
  {/if}

  <datalist id="roaster-suggestions">
    {#each roasters as name (name)}
      <option value={name}></option>
    {/each}
  </datalist>
  <datalist id="origin-suggestions">
    {#each origins as name (name)}
      <option value={name}></option>
    {/each}
  </datalist>
  <datalist id="processing-suggestions">
    {#each processingMethods as name (name)}
      <option value={name}></option>
    {/each}
  </datalist>

  {#snippet detail(name: CoffeeOriginField)}
    <div class="form-field field-{name}">
      <label for={name}>{COFFEE_ORIGIN_LABELS[name]}</label>
      <input id={name} {name} value={(coffee?.[name] ?? prefill?.[name]) ?? ''} autocomplete="off" />
    </div>
  {/snippet}

  {#snippet sizeChips()}
    <div class="form-field group-field">
      <span>Bag size</span>
      <div class="tab-group fill-sizes" role="group" aria-label="Bag size">
        {#each fillVariants as v, i (i)}
          <button type="button" aria-pressed={selectedVariant === i} onclick={() => chooseVariant(i)}>
            {v.label || (v.grams != null ? `${v.grams}g` : `Option ${i + 1}`)} · {v.costUsd != null
              ? usd(v.costUsd)
              : v.originalPrice}
          </button>
        {/each}
      </div>
    </div>
  {/snippet}

  <div class="form-grid">
  <div class="form-group top-group">
  <div class="form-field product-url-field span-all">
    <label for="product_url">Product page URL</label>
    <div class="inline-row">
      <input
        id="product_url"
        name="product_url"
        type="url"
        placeholder="https://roaster.example/products/…"
        value={(coffee?.product_url ?? prefill?.product_url) ?? ''}
        onkeydown={(e) => {
          // Enter here means "fill", not "submit the whole form".
          if (e.key === 'Enter') {
            e.preventDefault();
            fillFromPage();
          }
        }}
      />
      <div class="inline-row-actions" data-button-row>
        <button class="button fill-button" type="button" disabled={filling} onclick={fillFromPage}>
          {filling ? 'Filling…' : 'Fill from page'}
        </button>
        <BeanBaseSearch
          body={() => ({
            roaster: fieldValue('roaster'),
            coffee_name: fieldValue('coffee_name'),
            roast_date: fieldValue('roast_date'),
            product_url: fieldValue('product_url')
          })}
          matching={suggestMatching}
          disabled={roasterValue.trim() === ''}
          onpick={pickBeanBase}
        />
      </div>
    </div>
    {#if fillError}
      <p class="badge badge-urgent" role="alert">{fillError}</p>
      {#if unsavedUrl}
        <div class="fill-offer">
          <p class="fill-note">
            Save <code class="fill-offer-url">{unsavedUrl}</code> as the product page anyway?
          </p>
          <div class="fill-offer-actions">
            <button
              class="button button-secondary"
              type="button"
              onclick={() => {
                setField('product_url', unsavedUrl ?? '');
                unsavedUrl = null;
              }}>Yes</button
            >
            <button class="button button-ghost" type="button" onclick={() => (unsavedUrl = null)}>No</button>
          </div>
        </div>
      {/if}
    {/if}
    {#if fillNotes.length}
      <p class="text-muted fill-note" aria-live="polite">
        {fillNotes.join(' · ')}{#if beanBaseCredit}
          · <a href={beanBaseCredit} target="_blank" rel="noopener">From Loffee Labs Bean Base</a>{/if}
      </p>
    {/if}
    {#if fillVariants.length}
      {@render sizeChips()}
    {/if}
  </div>

  <div class="form-field field-roaster">
    <label for="roaster">Roaster</label>
    <input id="roaster" name="roaster" required oninput={syncImageFields} value={(coffee?.roaster ?? prefill?.roaster) ?? ''} list="roaster-suggestions" autocomplete="off" />
  </div>

  <div class="form-field field-coffee">
    <label for="coffee_name">Coffee</label>
    <input id="coffee_name" name="coffee_name" required oninput={syncImageFields} value={(coffee?.coffee_name ?? prefill?.coffee_name) ?? ''} />
  </div>

    <div class="form-field form-field-checkbox field-decaf">
      <label for="decaf">
        <input id="decaf" name="decaf" type="checkbox" checked={(coffee?.decaf ?? prefill?.decaf) === 1} />
        Decaf
      </label>
    </div>

    {@render detail('tasting_notes')}

    <div class="form-field field-image span-all">
      <!-- A one-line label so the input lines up with its row's (a 2-line label
           pushed it down); the hint moves into the placeholder. -->
      <label for="image_url">Image URL</label>
      <div class="inline-row">
        <input
          id="image_url"
          name="image_url"
          type="url"
          placeholder="Bag label or roaster logo"
          value={(coffee?.image_url ?? prefill?.image_url) ?? ''}
          oninput={() => {
            imageSource = '';
            syncImageFields();
          }}
        />
        <div class="inline-row-actions" data-button-row>
          <button class="button button-secondary" type="button" onclick={() => showPreview(fieldValue('image_url'))}>Preview</button>
          <ImageSuggest
            endpoint="{home}/api/coffees/image-suggest"
            body={() => ({
              roaster: fieldValue('roaster'),
              name: fieldValue('coffee_name'),
              origin: fieldValue('origin'),
              roastDate: fieldValue('roast_date'),
              product_url: fieldValue('product_url'),
              site: roasterWebsite || undefined
            })}
            matching={suggestMatching}
            siteLabel="Roaster website"
            disabled={!canSuggest}
            onpick={pick}
            onsite={(site) => (roasterWebsite = site)}
          />
          <button
            class="button button-danger button-ghost"
            type="button"
            onclick={() => {
              setField('image_url', '');
              imageSource = '';
              previewSrc = null;
              setRoasterDefault = false;
            }}>Discard image</button
          >
          <!-- The staged-changes UI only says "Pending: edited", so the button is the
               cue. No undo control: Discard/Cancel drops the mark with the rest. -->
          <button
            class="button button-ghost"
            type="button"
            aria-pressed={setRoasterDefault && canSetDefault}
            disabled={!canSetDefault || setRoasterDefault}
            onclick={() => (setRoasterDefault = true)}
            >{setRoasterDefault && canSetDefault ? 'Will be set as default' : 'Set as roaster default'}</button
          >
        </div>
      </div>
      {#if setRoasterDefault && canSetDefault}
        <input type="hidden" name="set_roaster_default" value="1" />
      {/if}
      <!-- Always sent: empty means cleared, so a staged merge never brings back the stored source. -->
      <input type="hidden" name="image_source_url" value={imageSource} />
      <input type="hidden" name="bean_base_id" value={beanBaseId} />
      {#if roasterWebsite}
        <input type="hidden" name="roaster_website" value={roasterWebsite} />
      {/if}
      <!-- Suggest results (spec "UI"). Every button is type="button" and the
           site box has no name, so nothing in here submits or stages the form.
           A click on the dialog itself (not its sheet) is a backdrop click. -->
      {#if defaultPreview}
        <figure class="default-preview">
          <img
            class="image-preview"
            src={defaultPreview}
            alt={`${roasterValue.trim()} logo`}
            style:background-color={backdrop(fills[defaultPreview])}
          />
          <figcaption class="text-muted fill-note">Roaster default</figcaption>
        </figure>
      {:else if previewSrc}
        {#if previewFailed}
          <p class="text-muted fill-note">Couldn't load image</p>
        {:else}
          <img
            class="image-preview"
            src={previewSrc}
            alt="Preview"
            style:background-color={backdrop(fills[previewSrc])}
            onerror={() => (previewFailed = true)}
          />
        {/if}
      {/if}
    </div>
  </div>

  <fieldset class="form-group">
    <legend>At a glance</legend>
    <div class="form-field field-processing">
      <label for="processing">Processing</label>
      <input
        id="processing"
        name="processing"
        value={(coffee?.processing ?? prefill?.processing) ?? ''}
        list="processing-suggestions"
        autocomplete="off"
      />
    </div>

    <div class="form-field field-roastlevel">
      <label for="roast_level">Roast level</label>
      <select id="roast_level" name="roast_level" onchange={roastLevelChanged}>
        <option value="">—</option>
        {#each levelOptions as level (level.roast_level)}
          <option value={level.roast_level} selected={(pickedLevel ?? currentLevel) === level.roast_level}>
            {level.roast_level}
          </option>
        {/each}
        <!-- Renamed away since it was picked: keep it showing, so the save says so instead of clearing the level. -->
        {#if heldLevel && !levelOptions.some((l) => l.roast_level === heldLevel)}
          <option value={heldLevel} selected>{heldLevel}</option>
        {/if}
      </select>
    </div>

    <div class="form-field field-roastdate">
      <label for="roast_date">Roast date</label>
      <input id="roast_date" name="roast_date" type="date" value={(coffee?.roast_date ?? prefill?.roast_date) ?? ''} />
    </div>
  </fieldset>

  <fieldset class="form-group">
    <legend>Bag</legend>
    <div class="form-field field-amount">
      <label for="amount_g">Amount (g)</label>
      <input id="amount_g" name="amount_g" type="number" step="any" value={(coffee?.amount_g ?? prefill?.amount_g) ?? ''} />
    </div>

    <div class="form-field field-cost">
      <label for="cost">Cost</label>
      <input id="cost" name="cost" type="number" step="0.01" value={(coffee?.cost ?? prefill?.cost) ?? ''} />
    </div>

    {#if subscriptions}
      <div class="form-field field-subscription">
        <label for="subscription_id">Subscription</label>
        <select id="subscription_id" name="subscription_id" onchange={fillFromPlan}>
          <option value="">None</option>
          {#each subscriptions as sub (sub.id)}
            <option value={sub.id} selected={Number(coffee?.subscription_id) === sub.id}>{sub.label}</option>
          {/each}
        </select>
      </div>
    {/if}
  </fieldset>

  <fieldset class="form-group">
    <legend>Freshness</legend>
    <div class="form-field field-restlow">
      <label for="rest_days_low">Min rest</label>
      <input id="rest_days_low" name="rest_days_low" type="number" step="1" value={(coffee?.rest_days_low ?? prefill?.rest_days_low) ?? ''} />
    </div>

    <div class="form-field field-resthigh">
      <label for="rest_days_high">Max rest</label>
      <input
        id="rest_days_high"
        name="rest_days_high"
        type="number"
        step="1"
        value={(coffee?.rest_days_high ?? prefill?.rest_days_high) ?? ''}
      />
    </div>
    {#if restNote}
      <p class="text-muted fill-note span-all">{restNote}</p>
    {/if}
  </fieldset>

  <fieldset class="form-group">
    <legend>Origin</legend>
    <div class="form-field field-origin">
      <label for="origin">Origin</label>
      <input id="origin" name="origin" value={(coffee?.origin ?? prefill?.origin) ?? ''} list="origin-suggestions" autocomplete="off" />
    </div>
    {@render detail('region')}
    {@render detail('producer')}
    {@render detail('farm')}
    <div class="form-field field-type">
      <label for="blend">Type</label>
      <select id="blend" name="blend" onchange={typeChanged}>
        <option value="0" selected={(coffee?.blend ?? prefill?.blend) != 1}>Single origin</option>
        <option value="1" selected={(coffee?.blend ?? prefill?.blend) == 1}>Blend</option>
      </select>
    </div>
    {@render detail('variety')}
    {@render detail('elevation')}
    {@render detail('harvest_time')}
    {@render detail('certification')}
  </fieldset>

  <fieldset class="form-group">
    <legend>Timeline</legend>
    {#if stage}
      <div class="form-field">
        <label for="stage">Create as</label>
        <select id="stage" name="stage">
          <option value="backlog" selected={stage === 'backlog'}>Backlog</option>
          <option value="open" selected={stage === 'open'}>Open</option>
          <option value="archive" selected={stage === 'archive'}>Archive</option>
        </select>
      </div>
    {/if}
    <div class="form-field field-frozenstart">
      <label for="frozen_start_date">Frozen start date</label>
      <input id="frozen_start_date" name="frozen_start_date" type="date" value={(coffee?.frozen_start_date ?? prefill?.frozen_start_date) ?? ''} />
    </div>

    <div class="form-field field-frozenend">
      <label for="frozen_end_date">Frozen end date</label>
      <input id="frozen_end_date" name="frozen_end_date" type="date" value={(coffee?.frozen_end_date ?? prefill?.frozen_end_date) ?? ''} />
    </div>
  </fieldset>

  {#if rating}
    <fieldset class="form-group rating-group">
      <legend>Rating</legend>
      <div>
        <RatingInput scale={rating.scale} name={valueChanged ? 'rating' : undefined} bind:value={ratingValue} bind:error={ratingError} />
        {#if ratingValue !== ''}
          <button class="button button-danger button-ghost remove-rating" type="button" onclick={() => (ratingValue = '')}>Remove rating</button>
        {/if}
      </div>
      <div class="form-field group-field field-comment">
        <label for="rating_comment">Comment</label>
        <textarea id="rating_comment" name={commentChanged ? 'rating_comment' : undefined} rows="4" maxlength={COMMENT_MAX} bind:value={ratingComment}></textarea>
        {#if ratingComment.length >= COMMENT_COUNT_FROM}<span class="text-muted comment-count">{ratingComment.length.toLocaleString('en-US')} / {COMMENT_MAX.toLocaleString('en-US')}</span>{/if}
      </div>
      {#if valueChanged}
        <!-- The staged scale holds only for the staged number: a retyped one is on the current scale. -->
        <input type="hidden" name="rating_scale" value={ratingValue === staged?.value ? staged.scale : scaleKey(rating.scale)} />
      {/if}
    </fieldset>
  {/if}

    {#if coffee}
      <input type="hidden" name="id" value={coffee.id} />
      <div class="form-field field-slug">
        <label for="slug">URL slug</label>
        <div class="inline-row">
          <input id="slug" name="slug" required readonly={slugLocked} bind:this={slugInput} value={coffee.slug} />
          {#if slugLocked}
            <button
              class="button button-secondary"
              type="button"
              aria-label="Edit URL"
              onclick={() => {
                slugLocked = false;
                slugInput.focus();
              }}>Edit</button
            >
          {:else}
            <button
              class="button button-secondary"
              type="button"
              aria-label="Cancel URL edit"
              onclick={() => {
                setField('slug', initialSlug);
                slugLocked = true;
              }}>Cancel</button
            >
          {/if}
        </div>
      </div>
    {/if}
  </div>

  {#if showSubmit}
    <button class="button" type="submit" disabled={onstage ? !mounted : false}>{submitLabel ?? (onstage ? 'Update' : 'Save')}</button>
  {/if}
  {#if oncancel}
    <button class="button button-ghost" type="button" onclick={oncancel}>Cancel</button>
  {/if}
  {@render actions?.()}
  {#if onclone && coffee && showClone}
    <button class="button button-secondary" type="button" onclick={cloneCurrent}>Clone</button>
  {/if}
</form>

{#if dialog}
  <StandardsDialog rows={dialog.rows} {roasterLink} onsave={(values, decisions) => finish({ values, decisions })} oncancel={() => finish(null)} />
{/if}

<style>
  /* The form follows the coffee page's order: a top group (like the page banner), then At a glance,
     Bag, Freshness, Origin, Timeline and Rating (the page's tile and card names), then the URL slug. Each group is its own grid, so a tall
     cell (a Fill's rest-days note, an image preview, a save-anyway prompt) only grows its
     own row. Base rule first, breakpoint overrides after (source-order cascade). */
  .form-grid {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .form-group {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
    display: grid;
    /* minmax(0, 1fr), not plain 1fr: an `fr` track's minimum is its content's natural
       size, so a wide select would make its own column wider than the others. */
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--space-2) var(--space-5);
  }
  /* The Type select is as tall as the Origin input beside it (a select's own height differs). Phones
     keep the 44px touch-target minimum every select has. */
  @media (min-width: 641px) {
    .field-type select {
      height: calc(1lh + 2 * var(--space-2) + 2px);
    }
  }
  .form-group legend {
    padding: 0;
    margin-bottom: var(--space-2);
    font-weight: 600;
    grid-column: 1 / -1;
  }
  /* Beside Roaster and Coffee: sits on the inputs' row, centered on them. */
  .field-decaf {
    align-self: end;
    min-height: 2.4rem;
  }
  .field-tasting_notes {
    grid-column: 1 / -1;
  }
  /* Roaster | Coffee (twice as wide) | Decaf at the row's right end, under the full-width URL row's right edge.
     Declared before the narrow-card and phone overrides below, which win by source order. */
  @media (min-width: 641px) {
    .top-group {
      grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto;
    }
    .top-group .field-decaf {
      justify-self: end;
    }
  }
  /* Product URL: the buttons always sit on their own row below the input, like Image URL's. */
  .product-url-field .inline-row-actions {
    flex-basis: 100%;
  }
  .span-all {
    grid-column: 1 / -1;
  }
  /* Rating in the first column, Comment across the other two. In a narrow column the slider goes under the box. */
  .form-group.rating-group {
    margin-bottom: var(--space-4);
  }
  .field-comment {
    display: flex;
    flex-direction: column;
  }
  .field-comment textarea {
    flex: 1; /* as tall as the rating beside it */
  }
  @media (min-width: 641px) {
    .field-comment {
      grid-column: span 2;
    }
  }
  @container card (width < 500px) {
    .field-comment {
      grid-column: auto;
    }
  }
  .rating-group :global(.rating-row) {
    flex-wrap: wrap;
  }
  .rating-group :global(.rating-slider) {
    flex-basis: 9rem;
  }
  /* Flush with the box, and close under the slider's numbers: part of the rating. */
  .remove-rating {
    margin: calc(-1 * var(--space-2)) 0 0;
    padding-inline: 0;
    min-height: 44px;
  }
  .comment-count {
    display: block;
    text-align: right;
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  /* Grid items default to min-width: auto, which fights the equal-column floor above. */
  .form-field {
    min-width: 0;
  }
  /* Inline in a Coffees card, the grid follows the card's width, not the viewport's, so
     fields stay >= ~150px: two columns under 500px, one under 330px. */
  @container card (width < 500px) {
    .form-group {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @container card (width < 330px) {
    .form-group {
      grid-template-columns: 1fr;
    }
  }
  @media (max-width: 640px) {
    .form-group {
      grid-template-columns: 1fr;
    }
    /* Phone: the image row's buttons take the full row and grow to share each
       line instead of a ragged 2 + 1 at content widths. Same as
       .fill-offer-actions (ui-rules 17). */
    .inline-row-actions {
      flex: 1 1 100%;
    }
    .inline-row-actions > :global(.button) {
      flex: 1 1 auto;
      text-align: center;
    }
  }
  .inline-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: stretch;
  }
  .inline-row input {
    flex: 1;
    /* A real floor (not 0) so a narrow row wraps its buttons onto their own
       line below instead of squeezing the input down toward nothing. */
    min-width: 10rem;
  }
  /* Button(s) never wrap their own label text, and never shrink below it —
     at phone width the row wraps the whole button/group below the input
     (see .inline-row-actions) rather than letting either side get squeezed. */
  .inline-row .button {
    flex-shrink: 0;
    white-space: nowrap;
  }
  /* Groups the trailing buttons (Preview, Discard image, Set as roaster
     default) into one flex item, so they wrap below the input together; at
     phone width the group then wraps inside itself rather than overflowing. */
  .inline-row-actions {
    display: flex;
    flex-wrap: wrap;
    min-width: 0;
    gap: var(--space-2);
  }
  /* "Fill from page" and "Filling…" share one width, so the buttons beside it don't shift. */
  .fill-button {
    min-width: 8.5rem;
    text-align: center;
  }
  /* The gap spaces them; app.css .button's margin would double it. */
  .inline-row-actions > :global(.button) {
    margin: 0;
  }
  .fill-note {
    margin: var(--space-1) 0 0;
    font-size: 0.85rem;
  }
  .fill-sizes {
    margin-top: var(--space-2);
  }
  /* Yes/No always go on their own row below the text (all widths, not just
     phone) rather than wrapping inline with it — the text (a full product
     URL) is unbounded length, so sharing a flex row with the buttons meant
     the buttons got squeezed or pushed off narrow screens. */
  .fill-offer-actions {
    display: flex;
    gap: var(--space-2);
    margin-top: var(--space-2);
  }
  .fill-offer-actions .button {
    flex: 1;
    margin: 0;
    text-align: center;
  }
  .fill-offer-url {
    overflow-wrap: anywhere;
  }
  .image-preview {
    display: block;
    margin-top: var(--space-2);
    width: 96px;
    height: 96px;
    object-fit: contain;
    border-radius: var(--radius);
  }
  .default-preview {
    margin: 0;
  }
  /* Locked (readonly) slug reads as disabled: same muted/gray treatment as
     the app's other muted text, and a "not-allowed" cursor. Unlocked (via
     Edit) it looks like every other input. */
  #slug:read-only {
    background: var(--color-border);
    color: var(--color-text-muted);
    cursor: not-allowed;
  }
</style>
