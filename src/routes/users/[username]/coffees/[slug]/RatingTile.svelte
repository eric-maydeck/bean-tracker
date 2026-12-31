<script lang="ts">
  // The coffee page's Rating tile and its window (#335). The tile uses the second tile row's classes, styled in +page.svelte.
  import RatingInput from '#lib/components/RatingInput.svelte';
  import { postAction } from '#lib/postAction.ts';
  import { COMMENT_COUNT_FROM, COMMENT_MAX, sameNumber, scaleKey } from '#lib/rating.ts';
  import { showToast } from '#lib/toast.svelte.ts';
  import { refreshTracked } from '#lib/urlState.ts';
  import type { PageData } from './$types';

  let { rating, url, owner }: { rating: NonNullable<PageData['rating']>; url: string; owner: boolean } = $props();

  const scores = $derived([{ from: 'Site', score: rating.site }, { from: 'BQ', score: rating.bq }].filter((s) => s.score));
  const rated = $derived(!!rating.form?.value);

  let dlg = $state<HTMLDialogElement>();
  let open = $state<'rate' | 'read' | null>(null);
  let cut = $state(false); // the tile shows only part of the comment
  let opened = $state({ value: '', comment: '' }); // what the window started with: the page may refresh behind it
  let value = $state('');
  let comment = $state('');
  let inputError = $state<string | null>(null);
  let failed = $state('');
  let busy = $state(false);

  function openWindow() {
    opened = { value: rating.form!.value, comment: rating.form!.comment };
    ({ value, comment } = opened);
    inputError = null;
    failed = '';
    open = 'rate';
  }
  $effect(() => {
    if (open && dlg && !dlg.open) {
      dlg.showModal();
      dlg.querySelector<HTMLElement>('h2')?.focus(); // not the box: a phone keyboard must not pop up on open
    }
  });

  // Only what was changed here is posted: a field left alone keeps whatever is stored now.
  const changes = $derived({ ...(!sameNumber(value, opened.value) && { rating: value }), ...(comment.trim() !== opened.comment && { comment }) });
  const changed = $derived(Object.keys(changes).length > 0);

  function measure(node: HTMLElement) {
    void rating.comment; // a new text in the same box must be measured again
    const check = () => { if (node.isConnected) cut = node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1; };
    const resized = new ResizeObserver(check); // fires once on observe
    resized.observe(node);
    document.fonts.ready.then(check);
    return () => resized.disconnect();
  }

  async function send(fields: Record<string, string>) {
    busy = true;
    failed = '';
    const at = url; // the Undo must reach this coffee from whatever page it is pressed on
    try {
      await postAction(`${at}?/rate`, { ...fields, scale: scaleKey(rating.form!.scale) }, async (data) => {
        const { before, after } = data as Record<'before' | 'after', { rating: number | null; comment: string | null }>;
        dlg?.close();
        const undo = () => postAction(`${at}?/restoreRating`, { before: JSON.stringify(before), after: JSON.stringify(after) })
          .catch((e: Error) => { throw new Error((e.cause as string) ?? e.message); });
        // A posted rating that leaves none both sides was a 0 where 0 means no rating.
        const said = before.rating !== null && after.rating === null ? 'Rating removed.'
          : !fields.rating || before.rating !== null || after.rating !== null ? 'Rating saved.'
          : before.comment !== after.comment ? 'Comment saved.' : '0 means no rating on your scale.';
        showToast(said, before.rating !== after.rating || before.comment !== after.comment ? { undo } : {});
        await refreshTracked();
      });
    } catch (e) {
      failed = ((e as Error).cause as string) ?? 'Could not save. Check your connection and try again.';
    }
    busy = false;
  }
  let pressedBackdrop = false;
  // Escape, the backdrop and Cancel ask before dropping what was typed, as the coffee form does.
  function leave() {
    if (open === 'rate' && changed && !confirm('You have unsaved changes. Discard them?')) return;
    dlg?.close();
  }
</script>

<div class="tile" data-tile="rating">
  <div class="tile-headrow">
    <span class="stat-label tile-head">Rating</span>
    {#if rating.form}
      <button type="button" class="see-details" aria-haspopup="dialog" aria-label={rated ? 'Edit rating' : undefined} onclick={openWindow}>{rated ? 'Edit' : 'Rate'}</button>
    {/if}
  </div>
  <div class="tile-main scores">
    {#each scores as { from, score } (from)}
      <span class="score">
        <span class="tile-big">{score!.text}<small>/{score!.max}</small></span>
        <span class="score-from" class:bq={from === 'BQ'}>{from}</span>
      </span>
    {:else}
      <span class="score"><span class="tile-big" aria-hidden="true">—</span><span class="none">Not rated yet</span></span>
    {/each}
  </div>
  <div class="comment-slot">
    {#if cut}
      <button type="button" class="comment-button" aria-haspopup="dialog" aria-label="Read the whole comment" onclick={() => (open = 'read')}><span class="tile-detail" {@attach measure}>{rating.comment}</span></button>
    {:else}
      <!-- visitors get nothing for no comment: a private one must not read as none -->
      <div class="tile-detail" {@attach measure}>{rating.comment ?? (owner ? 'No comment yet' : '')}</div>
    {/if}
  </div>
</div>

{#if open === 'read' ? rating.comment : open && rating.form}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (a modal dialog handles Escape and its backdrop) -->
  <dialog class="rating-dialog" aria-labelledby="rating-title" bind:this={dlg} onclose={() => (open = null)} oncancel={(e) => { e.preventDefault(); leave(); }} onkeydown={(e) => e.key === 'Escape' && (e.preventDefault(), leave())} onpointerdown={(e) => (pressedBackdrop = e.target === dlg)} onclick={(e) => e.target === dlg && pressedBackdrop && leave()}>
    <!-- the padding is on the body, so a press on the dialog itself is the backdrop -->
    <div class="body">
      <h2 id="rating-title" tabindex="-1">{open === 'read' ? 'Comment' : 'Rating'}</h2>
      {#if open === 'read'}
        <p class="full">{rating.comment}</p>
        <div class="dlg-buttons" data-button-row>
          <button type="button" class="button button-ghost" onclick={() => dlg?.close()}>Close</button>
        </div>
      {:else}
        <RatingInput scale={rating.form!.scale} bind:value bind:error={inputError} />
        <div class="form-field">
          <label for="rating-comment">Comment</label>
          <textarea id="rating-comment" rows="4" maxlength={COMMENT_MAX} bind:value={comment}></textarea>
          {#if comment.length >= COMMENT_COUNT_FROM}<span class="text-muted count">{comment.length.toLocaleString('en-US')} / {COMMENT_MAX.toLocaleString('en-US')}</span>{/if}
        </div>
        {#if rating.otherComment}<p class="text-muted note">{rating.otherComment === 'bq' ? 'BQ also has notes' : 'You also have a comment here'}</p>{/if}
        {#if rating.hiddenFromVisitors}<p class="text-muted note">Visitors don't see this</p>{/if}
        {#if failed}<p class="badge badge-urgent failed" role="alert">{failed}</p>{/if}
        <div class="dlg-buttons" data-button-row>
          <button type="button" class="button button-success button-solid" disabled={busy || !!inputError || !changed} onclick={() => send(changes)}>Save</button>
          <button type="button" class="button button-ghost" onclick={leave}>Cancel</button>
          {#if rated}<button type="button" class="button button-danger button-ghost" disabled={busy} onclick={() => send({ ...changes, rating: '' })}>Remove rating</button>{/if}
        </div>
      {/if}
    </div>
  </dialog>
{/if}

<style>
  .see-details { min-width: 44px; text-align: right; } /* "Edit" alone is narrower than a tap target */
  .tile-big small { font-size: 0.9rem; font-weight: 400; color: var(--color-text-muted); }
  /* Equal ratings side by side, each with its source in that source's color; two that don't fit (a long scale on a phone) wrap. */
  .tile.tile .scores.scores { flex-flow: row wrap; align-items: flex-start; gap: 0 var(--space-4); padding-bottom: 0.4rem; } /* doubled: beats the page's stacked tiles */
  .score { display: flex; flex-direction: column; align-items: flex-start; }
  .score-from { padding: 0.1rem 0.5rem; border-radius: 999px; background: var(--color-accent); color: var(--color-accent-contrast); font-size: 0.75rem; font-weight: 600; line-height: 1.3; }
  .score-from.bq { background: var(--color-possible); }
  @container (min-width: 641px) { .tile.tile .scores.scores { padding-top: 0.16rem; } } /* the row's other numbers are centered in 2.7rem */
  /* A phone's half-width tile: two ratings still share a line. */
  @container (max-width: 640px) {
    .tile.tile .scores.scores { column-gap: var(--space-2); }
    .score:not(:only-child) .tile-big { font-size: 1.5rem; }
    .score:not(:only-child) small { font-size: 0.75rem; }
  }
  .none { font-size: 0.85rem; line-height: 1.3; color: var(--color-text-muted); }
  .rating-dialog { width: min(28rem, 100% - 2rem); border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface); color: inherit; padding: 0; }
  .rating-dialog::backdrop { background: rgb(0 0 0 / 0.45); }
  .body { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); padding: var(--space-4); }
  h2 { padding: 0; border: 0; margin: 0; font-size: 1.1rem; }
  h2:focus { outline: none; }
  .form-field, .note { margin: 0; }
  .note { font-size: 0.85rem; }
  .count { align-self: flex-end; font-size: 0.8rem; font-variant-numeric: tabular-nums; }
  textarea { resize: vertical; }
  .failed { justify-self: start; margin: 0; white-space: normal; }
  .dlg-buttons { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: var(--space-2); }
  .dlg-buttons .button { margin: 0; min-height: 44px; }
  @media (max-width: 640px) {
    .dlg-buttons { grid-auto-flow: row; grid-template-columns: 1fr 1fr; }
    .dlg-buttons .button-danger, .dlg-buttons .button:only-child { grid-column: 1 / -1; }
  }
  .full { margin: 0; max-height: calc(100dvh - 11rem); overflow-y: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
  .comment-slot { display: flex; flex-direction: column; margin-top: auto; }
  /* The cut text itself, as a button: the padding makes a 44px target and the margin takes it back. */
  .comment-button { display: block; width: 100%; margin: -6px 0; padding: 6px 0; border: 0; background: none; font: inherit; color: inherit; text-align: left; cursor: pointer; }
</style>
