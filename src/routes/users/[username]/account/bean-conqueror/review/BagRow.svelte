<!-- One waiting bag: tick it, and say what the tick will do (create with a stage, or link). -->
<script lang="ts">
  import { suggestionOf } from '#lib/bagMatch.ts';
  import { tick } from 'svelte';
  import { page } from '$app/state';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import LinkPicker from '#lib/components/LinkPicker.svelte';
  import { formatDate } from '#lib/formatDate.ts';
  import { formatBag } from '#lib/grams.ts';
  import { usd } from '#lib/money.ts';
  import { asDateFormat } from '#lib/localDate.ts';
  import { linkPickerGroups, type LinkableCoffee } from '#lib/linkPicker.ts';
  import type { BagMatch, MatchCoffee } from '#lib/bagMatch.ts';
  import type { RowChoice } from '#lib/reviewRows.ts';
  import type { ReviewBag, Stage } from '#lib/server/bagCoffee.ts';

  // `bag` is as imported: a typed roaster is in `choice`. `roaster` is what will be stored.
  let { bag, roaster, match, choice, conflict, needsRoaster, hidden, coffees, linkable, onpatch, onroaster, oncreate, ondismiss }: {
    bag: ReviewBag;
    roaster: string | null;
    match: BagMatch;
    choice: RowChoice;
    conflict: boolean;
    needsRoaster: boolean;
    hidden: boolean;
    coffees: Map<number, MatchCoffee>;
    linkable: LinkableCoffee[];
    onpatch: (id: string, patch: Partial<RowChoice>) => void;
    onroaster: (id: string, text: string) => void;
    oncreate: (id: string) => void;
    ondismiss: (id: string) => void;
  } = $props();

  const STAGES: [Stage, string][] = [['backlog', 'Backlog'], ['open', 'Open'], ['archive', 'Archive']];

  const uid = $props.id();
  let picking = $state(false);
  let picked = $state<number | null>(null);
  // The select and the picker replace each other: focus follows.
  let select = $state<HTMLSelectElement>();
  let picker = $state<HTMLDivElement>();

  async function openPicker() {
    picked = choice.coffeeId;
    picking = true;
    await tick();
    picker?.querySelector('button')?.focus();
  }
  async function closePicker() {
    picking = false;
    await tick();
    select?.focus();
  }

  // A typed roaster can turn the row into a link, which takes the field away.
  function typed(input: HTMLInputElement) {
    onroaster(bag.id, input.value);
    requestAnimationFrame(() => {
      if (!input.isConnected && document.activeElement === document.body) select?.focus();
    });
  }

  const suggested = $derived(suggestionOf(match));
  // The suggestion, and a coffee picked by hand when it is another one.
  const links = $derived([...new Set([suggested, choice.coffeeId])].flatMap((id) => {
    const c = id === null ? undefined : coffees.get(id);
    return c ? [c] : [];
  }));
  const have = $derived(match.kind === 'have' && match.coffeeId !== null ? coffees.get(match.coffeeId) : undefined);
  const value = $derived(choice.coffeeId === null ? choice.stage : `link:${choice.coffeeId}`);
  const facts = $derived([
    bag.roaster, bag.origin, bag.roastDate ? formatDate(bag.roastDate) : 'No roast date',
    ...(bag.portions > 1 ? [`Split into ${bag.portions} for freezing`, bag.weightG != null && formatBag(bag.weightG, null), bag.cost != null && usd(bag.cost)] : [])
  ].filter(Boolean).join(' · '));

  function choose(e: Event & { currentTarget: HTMLSelectElement }) {
    const v = e.currentTarget.value;
    if (v === 'pick') {
      e.currentTarget.value = value;
      openPicker();
    } else if (v.startsWith('link:')) onpatch(bag.id, { coffeeId: Number(v.slice(5)) });
    else onpatch(bag.id, { coffeeId: null, stage: v as Stage });
  }
</script>

<li class="bag" id="bag-{bag.id}" {hidden}>
  <label class="tick">
    <input id="{uid}-tick" type="checkbox" aria-describedby="{uid}-facts" checked={choice.ticked} onchange={(e) => onpatch(bag.id, { ticked: e.currentTarget.checked })} />
  </label>

  <div class="what">
    <label class="name" for="{uid}-tick">
      <strong><CoffeeName name={bag.name} /></strong>
      {#if bag.decaffeinated}<span class="badge badge-decaf">Decaf</span>{/if}
    </label>
    <div class="text-muted" id="{uid}-facts">{facts}</div>
    {#if !bag.roaster && choice.coffeeId === null}
      <div class="form-field roaster">
        <input
          type="text"
          list="review-roasters"
          autocomplete="off"
          placeholder="Roaster"
          aria-label="Roaster for {bag.name}"
          value={choice.roaster}
          onchange={(e) => typed(e.currentTarget)}
        />
      </div>
    {/if}
    {#if have}
      <p class="note"><a href="{page.data.home}/coffees/{have.slug}">You already have this coffee</a></p>
    {:else if match.kind === 'have'}
      <p class="note">Same as another bag here</p>
    {/if}
    {#if conflict}<p class="note warn">Another selected bag links to this coffee</p>{/if}
    {#if needsRoaster}<p class="note warn">Type a roaster, or link it to a coffee</p>{/if}
    {#if bag.noCost && choice.coffeeId === null}
      <div class="gift">
        <span class="text-muted">No cost in BQ</span>
        <label><input type="checkbox" aria-label="Gift (free): {bag.name}" checked={choice.gift} onchange={(e) => onpatch(bag.id, { gift: e.currentTarget.checked })} /> Gift (free)</label>
      </div>
    {/if}
  </div>

  <div class="do">
    {#if picking}
      <div class="link-picker" bind:this={picker}>
        <LinkPicker
          groups={linkPickerGroups({ roaster, likelyMatchId: suggested }, linkable, asDateFormat(page.data.dateFormat))}
          label={`Coffee to link ${bag.name} to`}
          bind:value={picked}
        />
        <div class="buttons">
          <button class="button" type="button" disabled={picked == null} onclick={() => { onpatch(bag.id, { coffeeId: picked, ticked: true }); closePicker(); }}>Link</button>
          <button class="button button-ghost" type="button" onclick={closePicker}>Cancel</button>
        </div>
      </div>
    {:else}
      <select bind:this={select} class="ctl-select" aria-label="What to do with {bag.name}" {value} onchange={choose}>
        {#each STAGES as [stage, label] (stage)}<option value={stage}>Create as {label}</option>{/each}
        {#each links as c (c.id)}<option value="link:{c.id}">Link to “{c.coffee_name}”</option>{/each}
        <option value="pick" disabled={!linkable.length}>Link to another coffee…</option>
      </select>
      <div class="buttons">
        <button class="button button-secondary" type="button" aria-label="Edit {bag.name} before creating" onclick={() => oncreate(bag.id)}>Edit first</button>
        <button class="button button-danger" type="button" onclick={() => ondismiss(bag.id)}>Dismiss</button>
      </div>
    {/if}
  </div>
</li>

<style>
  .bag {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) minmax(0, 27rem);
    gap: var(--space-2) var(--space-3);
    align-items: start;
    padding: var(--space-3) 0;
    border-bottom: 1px solid var(--color-border);
    overflow-wrap: anywhere;
  }
  .bag[hidden] { display: none; }
  .bag:last-child { border-bottom: 0; }
  .tick { display: flex; justify-content: center; align-items: center; min-height: 44px; margin: calc((1.75rem - 44px) / 2) 0 0; cursor: pointer; }
  .tick input, .gift input { width: 1.15rem; height: 1.15rem; margin: 0; flex: none; accent-color: var(--color-accent); }
  .what { min-width: 0; }
  .name { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); min-height: 1.75rem; margin: 0; cursor: pointer; }
  .roaster { margin: var(--space-2) 0 0; max-width: 20rem; }
  .roaster input { min-height: 44px; }
  .note { margin: var(--space-1) 0 0; font-size: 0.9rem; }
  .note a { display: inline-flex; align-items: center; min-height: 44px; }
  .warn { color: var(--color-urgent); font-weight: 600; }
  .gift { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--space-4); }
  .gift label { display: inline-flex; align-items: center; gap: var(--space-2); min-height: 44px; margin: 0; font-weight: 600; cursor: pointer; }
  .do { display: flex; gap: var(--space-2); align-items: center; min-width: 0; }
  select { flex: 1; min-width: 0; width: 100%; text-overflow: ellipsis; }
  .buttons { display: flex; gap: var(--space-2); }
  .buttons .button { margin: 0; min-width: 5.5rem; }
  /* minmax(0, 1fr) keeps a long coffee name from widening its row. */
  .link-picker { flex: 1; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); }

  /* The list is the container: the actions drop under the name when it is narrow. */
  @container (max-width: 46rem) {
    .bag { grid-template-columns: 44px minmax(0, 1fr); }
    .do { grid-column: 2; flex-wrap: wrap; max-width: 30rem; }
    select { flex-basis: 100%; }
    .buttons { flex: 1; }
    .buttons .button { flex: 1; min-height: 44px; }
  }
</style>
