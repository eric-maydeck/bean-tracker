<script lang="ts">
  // The Beanconqueror.zip picker and Import button, a whole form: the account page and the setup wizard's import step share it.
  import { enhance } from '$app/forms';
  import { page } from '$app/state';
  import { undoCoffeeBatch } from '#lib/components/LastBatch.svelte';
  import { createdText } from '#lib/reviewRows.ts';
  import { showToast } from '#lib/toast.svelte.ts';
  import { labelTip } from '#lib/components/labelTip.ts';

  // `review`: the saved "Review before creating coffees" choice the box starts at.
  let { action, review }: { action: string; review: boolean } = $props();
  let picked = $state<string | null>(null);
  let tooBig = $state(false);
  let submitting = $state(false);
</script>

<form
  class="bq-upload"
  method="POST"
  {action}
  enctype="multipart/form-data"
  use:enhance={() => {
    submitting = true;
    const home = page.data.home; // the toast outlives the page
    return async ({ result, update }) => {
      await update({ navigate: false });
      submitting = false;
      if (result.type !== 'success') return;
      // update() resets the form (and its file input) only on success; after an error the file is still there to retry.
      picked = null;
      // Coffees were created automatically.
      const auto = result.data?.auto as { batchId: number | null; created: number } | null | undefined;
      const id = auto?.batchId;
      if (id) showToast(`${createdText(auto.created, 0)}.`, { undo: () => undoCoffeeBatch(home, id) });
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
  <!-- defaultChecked, not checked: the form's reset after an import lands on the choice just saved. -->
  <div class="form-field-checkbox bq-review"><label><input type="checkbox" name="review" defaultChecked={review} /> Review before creating coffees</label></div>
  <button class="button bq-go" type="submit" disabled={!picked || submitting}>
    <span class:bq-hide={submitting}>Import</span>
    <span class="bq-busy" class:bq-hide={!submitting} aria-hidden={!submitting}>Importing…</span>
  </button>
</form>
{#if tooBig}
  <p class="badge badge-urgent">Over 20 MB: upload Beanconqueror.zip (the regular export, not the one with photos)</p>
{/if}

<style>
  .bq-upload { display: flex; flex-wrap: nowrap; align-items: center; gap: var(--space-2) var(--space-4); }
  .bq-pick { display: flex; flex: 1; align-items: center; gap: var(--space-1) var(--space-3); min-width: 0; }
  .bq-choose, .bq-go { position: relative; min-height: 44px; margin: 0; display: inline-flex; align-items: center; justify-content: center; }
  .bq-choose:focus-within { outline: 2px solid var(--color-accent); outline-offset: 2px; }
  .bq-file { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Both labels share one cell, so "Importing…" never changes the button's size. */
  .bq-go { display: inline-grid; padding-inline: var(--space-5, 1.5rem); }
  .bq-go > span { grid-area: 1 / 1; }
  .bq-hide { visibility: hidden; }
  .bq-review { align-self: center; }
  .bq-review label { min-height: 44px; }
  /* The global .badge never wraps: this message is a sentence. */
  p.badge { white-space: normal; max-width: 100%; border-radius: var(--radius); padding: 0.3rem 0.8rem; }
  @media (max-width: 600px) {
    .bq-upload { flex-direction: column; align-items: stretch; }
    .bq-pick { flex-direction: column; align-items: stretch; }
    .bq-file { text-align: center; white-space: normal; overflow-wrap: anywhere; }
  }
</style>
