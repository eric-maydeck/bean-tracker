<script lang="ts">
  import { page } from '$app/state';
  import { R, linkable } from '#lib/paths.ts';
  import { truncTip } from '#lib/components/labelTip.ts';
  import { formatDate } from '#lib/formatDate.ts';
  import { averageText } from '#lib/rating.ts';
  import type { PickBrewer } from '#lib/pick/brewers.ts';
  import type { PickResult } from '#lib/pick/types.ts';
  import { KINDS } from './kinds';
  import ResultFrame from './ResultFrame.svelte';

  // The brewer result: the coffee card's shell with the gear card's facts, and Open brewer, Discard and (in the pop-up) Close.
  // `onback`: a shared result being viewed, which only views.
  // `custom`: a typed brewer (only a name): this sub line, the name on a tile, today's `customStats`, no badges or Open brewer.
  // `line` / `note`: the coffee it was paired with (`onbrew` when Brew now can take it); `onpick`: the "Pick a coffee" button.
  let { custom, customStats = [], brewer, result, out, brewed, busy, wide = false, ondiscard, onclose, onback, line, note, onbrew, onpick }: {
    line?: string; note?: string; onbrew?: () => void; onpick?: () => void;
    custom?: string; customStats?: { label: string; text: string }[];
    brewer: PickBrewer; result: PickResult; out: boolean; brewed: boolean; busy: boolean; wide?: boolean;
    ondiscard: () => void; onclose?: () => void; onback?: () => void;
  } = $props();
  const home = $derived(page.data.home);
  const toGear = $derived(linkable(page.data.visible, R.gear));
  const brewable = $derived(!!onbrew && linkable(page.data.visible, R.coffees));
  const count = $derived((onback ? 1 : (brewable || onpick ? 1 : 0) + 1) + (!custom && toGear ? 1 : 0) + (onclose ? 1 : 0));
  const SECTION = { drippers: 'Dripper', machines: 'Machine', brewers: 'Brewer' };

  // Only what has a value.
  const stats = $derived.by(() => {
    if (custom) return customStats;
    const { groups, info } = brewer;
    const own: [string, string | null | undefined][] = brewer.section === 'machines'
      ? [['Style', groups.machineStyle], ['Heating', info.heating], ['Group size', info.groupSize]]
      : [['Shape', groups.shape], ['Material', groups.material], ['Flow', groups.flow], ['Size', info.size]];
    const all: [string, string | null | undefined][] = [
      ...own,
      ['Brews', String(brewer.brews)],
      ['Last brewed', brewer.lastUsed && formatDate(brewer.lastUsed)],
      ['Average rating', info.rating != null ? averageText(info.rating, page.data.ratingShown.brew.max) : null],
      [info.favorite?.label ?? '', info.favorite?.name]
    ];
    return all.flatMap(([label, text]) => (text ? [{ label, text }] : []));
  });
</script>

{#snippet badges()}
  {#if !custom}
  <span class="badge badge-neutral">{SECTION[brewer.section]}</span>
  {#if brewer.typeLabel !== SECTION[brewer.section]}<span class="badge badge-neutral">{brewer.typeLabel}</span>{/if}
  {#if brewer.archived}<span class="badge badge-fresh">Archived</span>{/if}
  {#if brewer.gone}<span class="badge badge-urgent">No longer owned</span>{/if}
  {/if}
{/snippet}

{#snippet sub()}
  {#if wide}
    <p class="sub">{#if custom || brewer.brand}<span class="text-muted" use:truncTip>{custom ?? brewer.brand}</span>{/if}<span class="badges">{@render badges()}</span></p>
  {:else if custom || brewer.brand}
    <p class="text-muted">{custom ?? brewer.brand}</p>
  {/if}
{/snippet}

{#snippet grid()}
  {#each stats as s (s.label)}
    <div class="stat"><span class="stat-label">{s.label}</span><span class="stat-value" use:truncTip>{s.text}</span></div>
  {/each}
{/snippet}

{#snippet plain()}
  {#each stats as s (s.label)}<p class="text-muted">{s.label}: {s.text}</p>{/each}
  {@render badges()}
{/snippet}

{#snippet buttons()}
  {#if onback}<button type="button" class="button button-secondary" class:back={brewer.gone ? !!onclose : !onclose} disabled={busy} onclick={onback}>Back to my board</button>{/if}
  {#if brewable}<button type="button" class="button" disabled={busy || out} onclick={onbrew}>Brew</button>
  {:else if onpick}<button type="button" class="button button-secondary" data-pick disabled={busy || out} onclick={onpick}>Pick a coffee</button>{/if}
  {#if !custom && toGear}<a class="button" class:button-secondary={brewable} href={`${home}${KINDS.brewer.href(brewer)}`}>Open brewer</a>{/if}
  {#if !onback}<button type="button" class="button button-danger" disabled={busy || out} onclick={ondiscard}>Discard</button>{/if}
  {#if onclose}<button type="button" class="button button-secondary" data-close disabled={busy} onclick={onclose}>Close</button>{/if}
{/snippet}

<ResultFrame name={brewer.name} image={brewer.image} fill={brewer.fill} tile={!!custom} {wide} {result} {out} {brewed} four={count === 4} two={count <= 2 || !!brewer.gone} {line} note={brewable ? note : undefined} warn={brewer.gone ? "No longer owned, so it can't be picked or brewed with." : undefined} {sub} stats={grid} {plain} {buttons} />
