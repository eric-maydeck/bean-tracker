<script lang="ts">
  import type { Snippet } from 'svelte';
  // One setting: the label with a one-line help on the left, the control (children) on the right. `child` indents it under
  // its parent switch; `disabled` greys it until the parent is on; `stack` puts a wide control on its own line under the text on phones. `for` ties the label to a control's id.
  let { label, help, for: forId, child = false, disabled = false, stack = false, children }: {
    label: string; help?: string; for?: string; child?: boolean; disabled?: boolean; stack?: boolean; children?: Snippet;
  } = $props();
</script>

<div class="setting-row" class:child class:disabled class:stack data-row-scope>
  <div class="text">
    {#if forId}<label for={forId}>{label}</label>{:else}<b>{label}</b>{/if}
    {#if help}<span class="help">{help}</span>{/if}
  </div>
  {#if children}<div class="control">{@render children()}</div>{/if}
</div>

<style>
  .setting-row { display: flex; align-items: center; gap: var(--space-4); padding: var(--space-3) var(--space-4); border-top: 1px solid var(--color-border); }
  .child { padding-left: calc(var(--space-4) + var(--space-6)); }
  .disabled .text { opacity: 0.5; }
  .text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .text :is(b, label) { font-weight: 600; font-size: 1rem; }
  .help { color: var(--color-text-muted); font-size: 0.88rem; }
  .control { flex: none; max-width: 60%; display: flex; align-items: center; justify-content: flex-end; gap: var(--space-2); }
  .control :global(select) { max-width: 100%; }
  @media (max-width: 600px) {
    .setting-row { flex-wrap: wrap; }
    .control { max-width: 100%; }
    .stack .text { flex-basis: 100%; }
    .stack .control { justify-content: flex-start; }
  }
</style>
