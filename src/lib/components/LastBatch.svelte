<script module lang="ts">
  import { SvelteSet } from 'svelte/reactivity';
  import { postAction } from '#lib/postAction.ts';
  import { keptText } from '#lib/reviewRows.ts';
  import { showToast } from '#lib/toast.svelte.ts';
  import { refreshTracked } from '#lib/urlState.ts';

  // Batches undone since the app loaded, for an import result still on screen (BqImportResult).
  const undone = new SvelteSet<string>();
  export const batchUndone = (home: string, id: number): boolean => undone.has(`${home} ${id}`);

  // A toast's Undo of a coffee batch. `home` makes the URL absolute, so it still works after leaving the page.
  // A refusal throws the server's reason and refreshes, so a line that no longer applies goes away.
  export async function undoCoffeeBatch(home: string, id: number): Promise<void> {
    try {
      await postAction(`${home}/account/bean-conqueror?/undoBatch`, { id }, async (out) => {
        undone.add(`${home} ${id}`);
        await refreshTracked();
        const kept = keptText(out as { removed: number; unlinked: number; kept: number });
        if (kept) showToast(kept);
      });
    } catch (e) {
      await refreshTracked();
      const why = e instanceof Error ? e.cause : null;
      throw typeof why === 'string' ? new Error(why) : e;
    }
  }
</script>

<script lang="ts">
  // "Last created: … · Undo": the toast is too short for hundreds of coffees.
  import { page } from '$app/state';
  import Stamp from '#lib/components/Stamp.svelte';
  import { lastBatchText } from '#lib/reviewRows.ts';

  let { batch }: { batch: { id: number; at: number; created: number; linked: number } } = $props();

  async function undo() {
    try {
      await undoCoffeeBatch(page.data.home, batch.id);
      showToast('Undone.');
    } catch (e) {
      showToast(e instanceof Error && e.message ? e.message : 'Could not undo that.');
    }
  }
</script>

<p class="last">
  <span>Last created: {lastBatchText(batch.created, batch.linked)} · <Stamp iso={new Date(batch.at).toISOString()} minute /></span>
  <button class="button button-secondary" type="button" onclick={undo}>Undo</button>
</p>

<style>
  .last { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
  .last .button { margin: 0; min-height: 44px; min-width: 7rem; justify-content: center; }
</style>
