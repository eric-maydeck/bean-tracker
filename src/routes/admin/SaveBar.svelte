<script lang="ts">
  import { beforeNavigate } from '$app/navigation';
  // The staged-edits island (the coffee page's pattern, floated): shows only while something differs from what is saved, and
  // leaving asks first. `form` is the id of the form whose fields carry the staged values; `count` is how many edits are staged.
  let { count, valid = true, form, onrevert }: { count: number; valid?: boolean; form?: string; onrevert: () => void } = $props();
  const dirty = $derived(count > 0);
  beforeNavigate(({ cancel, shallow, type }) => {
    if (shallow && type === 'goto') return;
    if (dirty && !confirm('You have unsaved changes. Leave without saving?')) cancel();
  });
</script>

{#if dirty}
  <div class="save-island" role="group" aria-label="Unsaved changes">
    <span class="count">{count} unsaved {count === 1 ? 'change' : 'changes'}</span>
    <button type="button" class="button button-danger" onclick={onrevert}>Revert</button>
    <button type="submit" {form} class="button button-success button-solid" disabled={!valid}>Save all</button>
  </div>
{/if}

<style>
  /* Sticky, not fixed: it centres in the content column (not the window) and keeps its own room at the end of the page.
     Pinned above the phone bar (--bar-h exists only there) and the safe area. */
  .save-island {
    position: sticky; z-index: 40; bottom: calc(var(--bar-h, env(safe-area-inset-bottom, 0px)) + var(--space-3));
    display: flex; align-items: center; gap: var(--space-2) var(--space-3);
    width: fit-content; max-width: 100%; margin: var(--space-5) auto 0; padding: var(--space-2) var(--space-3);
    background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 999px; box-shadow: var(--shadow-hover);
  }
  .count { padding-left: var(--space-2); font-size: 0.9rem; white-space: nowrap; }
  .save-island .button { flex: none; white-space: nowrap; }
</style>
