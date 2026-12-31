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
  <div class="save-island sticks" role="group" aria-label="Unsaved changes">
    <span class="count">{count} unsaved {count === 1 ? 'change' : 'changes'}</span>
    <button type="button" class="button button-danger" onclick={onrevert}>Revert</button>
    <button type="submit" {form} class="button button-success button-solid" disabled={!valid}>Save all</button>
  </div>
{/if}

<style>
  .count { padding-left: var(--space-2); font-size: 0.9rem; white-space: nowrap; }
</style>
