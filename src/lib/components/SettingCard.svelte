<script lang="ts">
  import type { Snippet } from 'svelte';
  // A card of settings with a small uppercase heading (the account subpages); its children are SettingRows.
  let { title, id, children }: { title: string; id?: string; children: Snippet } = $props();
</script>

<section class="setting-card" data-row-scope {id}>
  <h2>{title}</h2>
  {@render children()}
</section>

<style>
  .setting-card { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius); margin-bottom: var(--space-4); }
  h2 { font-family: var(--font-sans); font-size: 0.78rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--color-text-muted); margin: 0; padding: var(--space-3) var(--space-4) 0; }
  :global(.setting-card > h2 + .setting-row, .setting-card > h2 + form > .setting-row) { border-top: 0; }
</style>
