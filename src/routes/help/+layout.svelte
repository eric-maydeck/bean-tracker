<script lang="ts">
  import { page } from '$app/state';

  let { data, children } = $props();
  const here = $derived(page.url.pathname.replace(/\/$/, '').split('/')[2]?.toLowerCase() ?? 'index');
</script>

<svelte:head>
  <title>Bean Tracker - Help</title>
</svelte:head>

<div class="help">
  <nav class="help-nav" aria-label="Guide pages">
    <ul>
      {#each data.nav as p (p.slug)}
        <li><a href={p.slug === 'index' ? '/help' : `/help/${p.slug}`} class:on={here === p.slug} aria-current={here === p.slug ? 'page' : undefined}>{p.title}</a></li>
      {/each}
    </ul>
  </nav>
  <article class="help-body">{@render children()}</article>
</div>

<style>
  .help { display: grid; grid-template-columns: 13rem minmax(0, 1fr); gap: var(--space-6); align-items: start; }
  .help-nav ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  .help-nav a { display: block; padding: var(--space-2) var(--space-3); border-radius: var(--radius); color: var(--color-text); text-decoration: none; }
  .help-nav a:hover { background: var(--color-surface); }
  .help-nav a.on { color: var(--color-accent); font-weight: 600; background: var(--color-surface); box-shadow: inset 3px 0 0 var(--color-accent); }
  .help-body { max-width: 46rem; min-width: 0; }
  .help-body :global(h1) { margin-top: 0; }
  .help-body :global(h2) { margin-top: var(--space-5); }
  @media (max-width: 640px) {
    .help { grid-template-columns: minmax(0, 1fr); gap: var(--space-4); }
    .help-nav a { padding: 0.7rem var(--space-3); } /* 44px tap targets */
  }
</style>
