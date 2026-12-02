<script lang="ts">
  import { page } from '$app/state';
  import { enhance } from '$app/forms';
  import Icon from '#lib/components/Icon.svelte';
  import CapItem from '#lib/components/CapItem.svelte';
  import { ACCOUNT_PAGES } from '#lib/nav.ts';
  let { data } = $props();
  const home = $derived(page.data.home);
</script>

<svelte:head>
  <title>Bean Tracker - Account</title>
</svelte:head>

<h1>Account</h1>
<p class="lead">Your profile, privacy and settings.</p>
{#if data.setupIncomplete}
  <form method="POST" action="?/dismissSetup" use:enhance class="finish-setup">
    <a class="button button-secondary" href="{home}/setup">Finish setting up</a>
    <button class="button button-ghost" type="submit">Dismiss</button>
    <p class="text-muted">Still open: {data.stillOpen.join(', ')}</p>
  </form>
{/if}

<!-- Same rules as the /stats tiles (ui-rules 28, 44, 55): a fixed column count, every tile the same size, titles and first caption lines level. -->
<div class="acct-tiles">
  {#each data.tiles as t (t.slug)}
    {@const p = ACCOUNT_PAGES.find((x) => x.slug === t.slug)!}
    <a class="acct-tile" href="{home}/account/{t.slug}" data-tile={t.slug}>
      <span class="at-icon"><Icon name={p.icon} /></span>
      <span class="at-title">{p.title}</span>
      <span class="cap-block at-cap"><span class="cap-list">{#each t.caption as c, i (i)}<CapItem>{c}</CapItem>{/each}</span></span>
      <span class="cap-block at-stat"><span class="cap-list">{#each t.stat as c, i (i)}<CapItem>{c}</CapItem>{/each}</span></span>
    </a>
  {/each}
</div>

<style>
  .finish-setup { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-bottom: var(--space-4); }
  .finish-setup p { flex-basis: 100%; margin: 0; }
  .acct-tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--space-3); }
  .acct-tile {
    display: grid; grid-template-rows: 1.75rem 2.5em 3.2em 2.6em; align-content: start; justify-items: center; text-align: center; gap: var(--space-1);
    min-width: 0; min-height: 11rem; box-sizing: border-box; padding: var(--space-4) var(--space-3); text-decoration: none; color: inherit;
    background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius);
    transition: background-color 150ms ease, border-color 150ms ease;
  }
  @media (hover: hover) {
    .acct-tile:hover { background: color-mix(in srgb, var(--color-accent) 8%, var(--color-surface)); border-color: color-mix(in srgb, var(--color-accent) 40%, var(--color-border)); }
  }
  .acct-tile:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
  /* Hero-style tiles: the page name is the tile's headline (display font, large, label color), the caption explains it.
     The title row is two lines tall for every tile, so the first caption line starts at the same spot across a row (ui-rules 44). */
  .at-icon { color: var(--color-accent); line-height: 0; }
  .at-icon :global(.icon) { width: 1.75rem; height: 1.75rem; }
  .at-title { display: flex; align-items: center; justify-content: center; text-align: center; font-family: var(--font-display); font-size: 1.35rem; font-weight: 600; color: var(--color-label); line-height: 1.15; }
  .at-cap { color: var(--color-text-muted); font-size: 0.9rem; line-height: 1.5; }
  /* The stat line sits at the tile's foot, level across a row, in the accent color. */
  .at-stat { align-self: end; color: var(--color-accent); font-size: 0.85rem; font-weight: 600; line-height: 1.4; }
  @media (max-width: 640px) {
    .acct-tiles { grid-template-columns: repeat(2, 1fr); gap: var(--space-2); }
    .acct-tile { padding: var(--space-3) var(--space-2); min-height: 10rem; }
    .at-title { font-size: 1.15rem; }
  }
</style>
