<script lang="ts">
  import type { Snippet } from 'svelte';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import { truncTip } from '#lib/components/labelTip.ts';
  import type { PickResult } from '#lib/pick/types.ts';

  // The result card's shell: thumbnail (or a name tile), name row with its badges, the body and the button row.
  // `wide` (the inline card, and the result pop-up where the layout is wide): the head and every detail are rows of one grid.
  let { name, image, fill, tile = false, wide, result, out, brewed, four, pair = false, two = false, line, note, warn, sub, stats, plain, buttons }: {
    name: string; image: string | null; fill: string | null; tile?: boolean; wide: boolean; result: PickResult; out: boolean; brewed: boolean;
    four: boolean; pair?: boolean; two?: boolean; // the button grid: 2x2 (a row of 4 where wide), or 2 columns; else 3
    line?: string; note?: string; // the pair it was picked into, and what Brew now will leave out
    warn?: string; // why it can only be looked at
    sub: Snippet; stats: Snippet; plain: Snippet; buttons: Snippet;
  } = $props();
</script>

{#snippet head()}
  <div class="head" class:full={wide}>
    <!-- one line: the name truncates, a badge never wraps it or changes the height -->
    <div class="name-row">
      <h3 class="name" use:truncTip>{#if out}<s><CoffeeName {name} /></s>{:else}<CoffeeName {name} />{/if}</h3>
      {#if result.via === 'success'}<span class="badge badge-warm">Critical success</span>{/if}
      {#if result.via === 'fail'}<span class="badge badge-urgent">Critical fail</span>{/if}
      {#if out}<span class="badge badge-neutral">Out for today</span>{/if}
      {#if brewed && !out}<span class="badge badge-fresh">Brewed today</span>{/if}
    </div>
    {@render sub()}
  </div>
{/snippet}

<article class="pick-card" class:wide class:noimg={!image && !tile} aria-label="Pick result">
  {#if tile}<div class="card-thumb tile" aria-hidden="true"><span>{name}</span></div>
  {:else if image}<img class="card-thumb" src={image} alt="" style:background-color={fill} />{/if}
  <div class="rest">
    <div class="card-body">
      {#if wide}
        <!-- the same space between all of them -->
        <div class="stat-grid">
          {@render head()}
          {@render stats()}
        </div>
      {:else}
        {@render head()}
        {@render plain()}
      {/if}
    </div>
    {#if line}
      <div class="paired">
        <p class="paired-line" use:truncTip>{line}</p>
        {#if note}<p class="text-muted">{note}</p>{/if}
      </div>
    {/if}
    {#if warn}<p class="viewas-note warn">{warn}</p>{/if}
    <div class="buttons" class:four class:pair class:two>{@render buttons()}</div>
  </div>
</article>

<style>
  /* the thumbnail fills the width, so the card's padding is the same left, top and right of it */
  .pick-card { width: 280px; max-width: 100%; display: flex; flex-direction: column; }
  .pick-card.wide { width: 100%; } /* inline: the card's whole width (the overlay's stays 280px) */
  /* a custom entry's stand-in for the photo: its name on a tinted square, the same size and place as a thumbnail */
  .tile { display: grid; place-items: center; padding: var(--space-4); box-sizing: border-box; background: color-mix(in srgb, var(--color-warm) 14%, var(--color-surface)); border: 1px solid color-mix(in srgb, var(--color-warm) 40%, transparent); }
  .tile span { font-family: var(--font-display); font-size: 1.75rem; line-height: 1.2; text-align: center; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 5; line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
  .rest { display: flex; flex-direction: column; flex: 1; min-width: 0; }
  .card-body { margin-bottom: var(--space-3); }
  .name-row { display: flex; align-items: center; gap: var(--space-2); min-height: 1.9rem; }
  .name { margin: 0; padding: 0; border: 0; font-size: 1rem; flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name-row .badge { flex: none; white-space: nowrap; }
  .head :global(.sub) { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
  .head :global(.sub > span:first-child) { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .head :global(.badges) { display: flex; gap: var(--space-1); flex: none; }
  .head.full, .card-body :global(.stat.full) { grid-column: 1 / -1; }
  .head.full :global(p) { margin: 0; }
  .card-body .stat-grid { grid-template-columns: repeat(auto-fill, minmax(7rem, 1fr)); gap: var(--space-2); }
  .card-body :global(.stat) { min-width: 0; gap: 0; }
  .card-body :global(.stat-label) { line-height: 1.2; }
  .card-body :global(.stat-value) { font-size: 0.85rem; line-height: 1.3; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-body :global(.stat-value.roast-row) { display: flex; gap: var(--space-1); }
  /* same size, close together, one aligned row at the card's foot */
  .buttons { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-2); margin-top: auto; }
  .buttons.four, .buttons.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .buttons :global(.back) { grid-column: span 2; }
  .warn { margin: 0 0 var(--space-2); font-size: 0.85rem; line-height: 1.3; }
  /* the warning takes its room from the photo (contained), so the phone pop-up never has to scroll to its buttons */
  .pick-card:not(.wide):has(.warn) .card-thumb { aspect-ratio: auto; height: 12rem; object-fit: contain; }
  .paired { margin: 0 0 var(--space-2); font-size: 0.85rem; line-height: 1.3; min-width: 0; }
  .paired p { margin: 0; overflow-wrap: anywhere; }
  .paired .paired-line { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* with "Pick a …" in the row, the narrow pop-up's cells are too small for 3 across */
  .pick-card:not(.wide) .buttons:has(> :global([data-pick])) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pick-card:not(.wide) .buttons:has(> :global([data-pick])) > :global(:last-child:nth-child(odd)) { grid-column: span 2; }
  /* five (Brew, Pick a brewer, Open coffee, Discard, Close): the two next steps on a row of halves, the rest on a row of thirds */
  .pick-card .buttons.buttons:has(> :global(:nth-child(5))) { grid-template-columns: repeat(6, minmax(0, 1fr)); }
  .buttons:has(> :global(:nth-child(5))) > :global(*) { grid-column: span 2; }
  .buttons:has(> :global(:nth-child(5))) > :global(:nth-child(-n + 2)) { grid-column: span 3; }
  .buttons :global(.button) { margin: 0; padding: 0.35rem 0.25rem; min-height: 36px; font-size: 0.85rem; justify-content: center; white-space: nowrap; box-sizing: border-box; }
  .buttons :global(a.button) { display: flex; align-items: center; text-decoration: none; }
  @media (max-width: 640px) { .buttons :global(.button) { min-height: 44px; } }
  /* The inline card on a desktop: as tall as the D20 tray (--pick-h), the thumbnail as tall as the card (the same padding all round)
     with the detail beside it. The thumbnail is square where the detail keeps 380px (two columns of ~186px: a date range or a cost and
     bag fit untruncated); narrower, it gives up width down to 160px, a portrait slot with the picture contained on its fill.
     A card with an image keeps that height; one without is as tall as its content. Under 540px of container: the vertical card. */
  @container card (min-width: 540px) {
    .pick-card.wide { --thumb: clamp(160px, 100cqi - var(--space-4) - 380px, calc(var(--pick-h, 360px) - 2 * var(--space-4) - 2px)); width: 100%; display: grid; grid-template-columns: var(--thumb) minmax(0, 1fr); gap: var(--space-4); }
    .pick-card.wide:not(.noimg) { height: calc(var(--pick-h, 360px) - 2 * var(--space-4) - 2px); grid-template-rows: minmax(0, 1fr); } /* the row is the card's height: the detail shrinks, never pushes the buttons out */
    .pick-card.wide.noimg { display: block; }
    .wide .card-thumb { margin: 0; aspect-ratio: auto; height: 100%; }
    .wide .card-body { margin: 0 0 var(--space-2); flex: 1; min-height: 0; overflow: hidden; }
    /* two columns (origin left, roast level right ...); one fixed gap between every row, the slack (a sparse coffee) goes above the buttons */
    .wide .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); align-content: start; row-gap: 0.375rem; } /* 6px: the densest coffee (head, ten stats, tasting notes) fits the 360px card with its buttons on one row */
    .wide .name-row { min-height: 1.5rem; } /* a badge appearing never changes the height */
  }
  @container card (min-width: 640px) { .wide .buttons.four:not(.pair) { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  /* one row beside the thumbnail: a second would cut the detail of the fixed-height card */
  @container card (min-width: 540px) { .wide .buttons.four:has(> :global([data-pick])) { grid-template-columns: repeat(4, minmax(max-content, 1fr)); } }
</style>
