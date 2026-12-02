<script lang="ts">
  import { beforeNavigate } from '$app/navigation';
  // The staged-edits bar (the coffee page's pattern): shows only while something differs from what is saved, and leaving asks first.
  // `form` is the id of the form whose fields carry the staged values.
  let { dirty, valid = true, form, onrevert }: { dirty: boolean; valid?: boolean; form?: string; onrevert: () => void } = $props();
  beforeNavigate(({ cancel, shallow, type }) => {
    if (shallow && type === 'goto') return;
    if (dirty && !confirm('You have unsaved changes. Leave without saving?')) cancel();
  });
</script>

{#if dirty}
  <div class="save-bar" role="group" aria-label="Unsaved changes">
    <span class="text-muted">You have unsaved changes.</span>
    <button type="button" class="button button-danger" onclick={onrevert}>Revert</button>
    <button type="submit" {form} class="button button-success button-solid" disabled={!valid}>Save changes</button>
  </div>
{/if}

<style>
  .save-bar {
    position: sticky; bottom: 0; z-index: 5; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end;
    gap: var(--space-2) var(--space-3); padding: var(--space-3) var(--space-4); margin-top: var(--space-4);
    background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius);
  }
  .save-bar span { margin-right: auto; }
</style>
