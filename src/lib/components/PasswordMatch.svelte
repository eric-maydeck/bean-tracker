<script lang="ts">
  import Icon from '#lib/components/Icon.svelte';
  // Live "do the two passwords agree" line under a confirm field; silent until the confirm field has text.
  let { a, b }: { a: string; b: string } = $props();
  const ok = $derived(a === b);
</script>

<p class="pw-match" class:ok aria-live="polite">
  {#if b}{#if ok}<Icon name="check" /> Passwords match{:else}Passwords don't match yet{/if}{/if}
</p>

<style>
  .pw-match { margin: 0; min-height: 1.4em; font-size: 0.9rem; color: var(--color-text-muted); display: flex; align-items: center; gap: var(--space-1); }
  .pw-match.ok { color: var(--color-fresh); font-weight: 600; }
  .pw-match :global(svg) { width: 1em; height: 1em; }
</style>
