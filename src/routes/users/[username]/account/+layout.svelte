<script lang="ts">
  let { children } = $props();
</script>

<!-- Settings are short lists: a readable column, not the page's full width. -->
<div class="acct">{@render children()}</div>

<style>
  .acct { max-width: 52rem; }
  .acct :global(.lead) { color: var(--color-text-muted); margin: 0 0 var(--space-5); }
  .acct :global(p.badge) { white-space: normal; max-width: 100%; border-radius: var(--radius); padding: 0.3rem 0.8rem; }
</style>
