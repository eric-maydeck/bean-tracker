<script lang="ts">
  import { page } from '$app/state';
  import { R, linkable } from '#lib/paths.ts';
  import RoastBeans from '#lib/components/RoastBeans.svelte';
  import Usd from '#lib/components/Usd.svelte';
  import { truncTip } from '#lib/components/labelTip.ts';
  import { originWithFlag } from '#lib/countryFlags.ts';
  import { formatDate } from '#lib/formatDate.ts';
  import { formatBag } from '#lib/grams.ts';
  import type { PickCoffee, PickResult } from '#lib/pick/types.ts';
  import ResultFrame from './ResultFrame.svelte';

  // The /coffees cards view's card (same fields, order and classes) with Brew, Discard and Open coffee under it.
  // `wide` (the inline card, and the result pop-up where the layout is wide): the coffee page's detail as stats (origin, roast level, producer,
  // region, ...) in place of the plain lines, one fixed gap between rows. `onclose` is set only where the card can be dismissed
  // (the result pop-up).
  // `onback`: a shared result being viewed, which only views: no Brew or Discard, a Back to my board button instead.
  // `line` / `note`: the brewer it was paired with; `onpick`: the "Pick a brewer" button.
  let { custom, customStats = [], coffee, result, out, brewed, busy, wide = false, onbrew, ondiscard, onopen, onclose, onback, line, note, onpick }: {
    line?: string; note?: string; onpick?: () => void;
    onback?: () => void;
    custom?: string; // a custom coffee (only a name): this sub line in place of the roaster, the name on a tile in the thumbnail's place, no Brew or Open
    customStats?: { label: string; text: string }[]; // a custom coffee's detail (today's game), in place of the coffee page's
    coffee: PickCoffee; result: PickResult; out: boolean; brewed: boolean; busy: boolean; wide?: boolean;
    onbrew: () => void; ondiscard: () => void; onopen: () => void; onclose?: () => void;
  } = $props();
  const toCoffee = $derived(linkable(page.data.visible, R.coffees)); // Brew and Open coffee go into the Coffees section

  const locked = $derived(busy || out);
  const brewable = $derived(!custom && toCoffee);
  const count = $derived((brewable ? 2 : 0) + (onpick ? 1 : 0) + 1 + (onclose ? 1 : 0));
  const info = $derived(coffee.info);

  // Most useful first; only what has a value; the first 10 (5 rows of 2) fit the card with the head, the tasting notes line and one fixed gap between all of them.
  // The coffee page's labels (COFFEE_ORIGIN_LABELS) and stat styles.
  type Stat = { label: string; text?: string; cost?: number; kind?: 'origin' | 'roast' };
  // The pair lines take rows from the fixed-height card.
  const room = $derived(10 - (line ? 2 : 0) - (note && brewable ? 2 : 0));
  const stats = $derived.by((): Stat[] => {
    if (custom) return customStats;
    const rest = info?.drinkAfter && info.drinkBefore ? `${formatDate(info.drinkAfter)} – ${formatDate(info.drinkBefore)}` : '';
    const all: (Stat | false | '' | null | undefined)[] = [
      coffee.origin && { label: 'Origin', kind: 'origin' },
      coffee.roastLevel && { label: 'Roast level', kind: 'roast' },
      coffee.processing && { label: 'Processing', text: coffee.processing },
      info && (info.costPerGram != null ? { label: 'Cost', cost: info.costPerGram, text: info.amountG != null ? ` · ${formatBag(info.amountG, info.gramsLeft)}` : '' } : info.amountG != null && { label: 'Bag', text: formatBag(info.amountG, info.gramsLeft) }),
      info?.roastDate && { label: 'Roasted', text: `${formatDate(info.roastDate)}${info.daysSinceRoast != null ? ` (${info.daysSinceRoast}d ago)` : ''}` },
      rest && { label: 'Rest window', text: rest },
      info?.producer && { label: 'Producer', text: info.producer },
      info?.variety && { label: 'Variety', text: info.variety }, // before Region: a paired card has room for 8
      info?.region && { label: 'Region', text: info.region },
      info?.elevation && { label: 'Elevation', text: info.elevation },
      info?.farm && { label: 'Farm', text: info.farm },
      info?.harvestTime && { label: 'Harvest', text: info.harvestTime },
      info?.certification && { label: 'Certification', text: info.certification }
    ];
    return all.filter((s): s is Stat => !!s).slice(0, room);
  });
</script>

{#snippet badges()}
  {#if info?.status === 'archive'}<span class="badge badge-fresh">Archive</span>{:else if info?.status === 'open'}<span class="badge badge-warm">Open</span>{:else if info}<span class="badge badge-neutral">Backlog</span>{/if}
  {#if coffee.decaf}<span class="badge badge-decaf">Decaf</span>{/if}
  {#if coffee.category === 'frozen'}<span class="badge badge-frozen">Frozen</span>{/if}
{/snippet}

{#snippet sub()}
  {#if wide}
    <p class="sub"><span class="text-muted" use:truncTip>{custom ?? coffee.roaster}</span><span class="badges">{@render badges()}</span></p>
  {:else}
    <p class="text-muted">{custom ?? coffee.roaster}</p>
    {#if !custom}
    <p>{coffee.origin ? originWithFlag(coffee.origin) : 'Origin unknown'}</p>
    <p class="roast-row"><RoastBeans degrees={info?.degrees ?? 0} /><span class="text-muted">{coffee.roastLevel ?? 'Roast level unknown'}</span></p>
    {/if}
  {/if}
{/snippet}

{#snippet grid()}
  {#each stats as s (s.label)}
    <div class="stat">
      <span class="stat-label">{s.label}</span>
      {#if s.kind === 'roast'}
        <span class="stat-value roast-row"><RoastBeans degrees={info?.degrees ?? 0} /><span use:truncTip>{coffee.roastLevel}</span></span>
      {:else}
        <span class="stat-value" use:truncTip>{#if s.kind === 'origin'}{originWithFlag(coffee.origin ?? '')}{:else}{#if s.cost != null}<Usd n={s.cost} suffix="/g" />{/if}{s.text}{/if}</span>
      {/if}
    </div>
  {/each}
  {#if info?.tastingNotes}
    <div class="stat full">
      <span class="stat-label">Tasting notes</span>
      <span class="stat-value" use:truncTip>{info.tastingNotes}</span>
    </div>
  {/if}
{/snippet}

{#snippet plain()}
  {#if coffee.processing}<p class="text-muted">{coffee.processing}</p>{/if}
  {#if custom}{#each customStats as s (s.label)}<p class="text-muted">{s.label}: {s.text}</p>{/each}{/if}
  {#if info}
    <p class="text-muted">
      {#if page.data.hideCosts}{info.amountG != null ? formatBag(info.amountG, info.gramsLeft) : 'Amount unknown'}{:else}
      {#if info.costPerGram != null}<Usd n={info.costPerGram} suffix="/g" />{:else}Cost unknown{/if}
      {info.amountG != null ? ` · ${formatBag(info.amountG, info.gramsLeft)}` : ''}{/if}
    </p>
    {#if info.roastDate}
      <p class="text-muted">
        Roasted {formatDate(info.roastDate)}
        {info.daysSinceRoast != null ? ` (${info.daysSinceRoast}d ago)` : ''}
      </p>
    {/if}
    {#if info.drinkAfter && info.drinkBefore}
      <p class="text-muted">Rest window: {formatDate(info.drinkAfter)} – {formatDate(info.drinkBefore)}</p>
    {/if}
  {/if}
  {@render badges()}
{/snippet}

<!-- A shared result: Back to my board (two columns wide) where Brew and Discard sit; in the custom pop-up it pairs with Close. -->
{#snippet buttons()}
  {#if onback}<button type="button" class="button button-secondary" class:back={!(custom && onclose)} disabled={busy} onclick={onback}>Back to my board</button>
  {:else}
    {#if brewable}<button type="button" class="button" disabled={locked} onclick={onbrew}>Brew</button>{/if}
    {#if onpick}<button type="button" class="button button-secondary" data-pick disabled={locked} onclick={onpick}>Pick a brewer</button>{/if}
  {/if}
  {#if brewable}<button type="button" class="button button-secondary" disabled={busy} onclick={onopen}>Open coffee</button>{/if}
  {#if !onback}<button type="button" class="button button-danger" disabled={locked} onclick={ondiscard}>Discard</button>{/if}
  {#if onclose}<button type="button" class="button button-secondary" data-close disabled={busy} onclick={onclose}>Close</button>{/if}
{/snippet}

<ResultFrame name={coffee.name} image={coffee.image} fill={coffee.fill} tile={!!custom} {wide} {result} {out} {brewed}
  four={onpick ? count === 4 : !!onclose} two={!!onpick && count === 2} pair={!!(custom && onback && onclose)} {line} note={brewable ? note : undefined} {sub} stats={grid} {plain} {buttons} />
