<script lang="ts">
  import { page } from '$app/state';
  import Icon from '#lib/components/Icon.svelte';
  let { children } = $props();
  const pager = $derived(page.data.pager as { prev?: { slug: string; title: string }; next?: { slug: string; title: string } } | undefined);
</script>

<svelte:head>
  <title>Bean Tracker - Help</title>
</svelte:head>

<!-- The guide's page list is the Help panel in the site menu (SiteNav). -->
<article class="help-body">{@render children()}</article>
{#if pager}
  <nav class="pager" aria-label="Guide pages">
    {#if pager.prev}<a class="card pager-link" href="/help/{pager.prev.slug}" rel="prev"><Icon name="caret-left" /><span class="pl-text"><span class="pl-label">Previous</span><span class="pl-title">{pager.prev.title}</span></span></a>{:else}<span></span>{/if}
    {#if pager.next}<a class="card pager-link next" href={pager.next.slug === 'index' ? '/help' : `/help/${pager.next.slug}`} rel="next"><span class="pl-text"><span class="pl-label">Next</span><span class="pl-title">{pager.next.title}</span></span><Icon name="caret-right" /></a>{/if}
  </nav>
{/if}

<style>
  .pager { max-width: 46rem; display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); margin-top: var(--space-5); }
  .pager-link { display: flex; align-items: center; gap: var(--space-2); min-height: 44px; text-decoration: none; color: inherit; min-width: 0; }
  .pager-link.next { grid-column: 2; justify-content: flex-end; text-align: right; } /* mirrors Previous: text hugs its arrow */
  .pager-link :global(svg) { width: 1.1rem; height: 1.1rem; flex: none; }
  .pl-text { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; }
  .next .pl-text { align-items: flex-end; }
  .pl-label { color: var(--color-text-muted); font-size: var(--font-size-sm, 0.875rem); }
  .pl-title { overflow-wrap: anywhere; }
  .help-body :global(.toc) { margin: var(--space-3) 0; }
  .help-body :global(.toc ul) { margin: 0; padding-left: var(--space-5); }
  .help-body :global(.toc a) { display: inline-block; padding: var(--space-1) 0; }
  .help-body :global(h2) { scroll-margin-top: var(--space-4); }
  .help-body { max-width: 46rem; min-width: 0; }
  .help-body :global(h1) { margin-top: 0; }
  .help-body :global(h2) { margin-top: var(--space-5); }
</style>
