<script lang="ts">
  import { tick } from 'svelte';
  import { fly } from 'svelte/transition';
  import type { Category, CritMode, Fill, GameRules, Iteration, PickItem, PickRules, SortGroup, SortRule } from '#lib/pick/types.ts';
  import { resolveBrewers, type BrewerRules, type BrewerSort, type PickBrewer } from '#lib/pick/brewers.ts';
  import BrewerPool from './BrewerPool.svelte';
  import { KINDS } from './kinds';
  import { cleanName, MAX_NAME } from '#lib/pick/profiles.ts';
  import CritPicker from './CritPicker.svelte';
  import CopyDialog from '#lib/components/CopyDialog.svelte';
  import { showCopyButton } from '#lib/copyToAccount.ts';
  import { page } from '$app/state';
  import type { Kind } from '#lib/pick/types.ts';

  let { kind, custom = false, rules: game, items, eligible, names, selected, open, ontoggle, onchange, onpick, onsave, onsaveas, ondelete, onreset, onrevert, canSave, locked, sourceName = '' }: {
    kind: Kind; rules: GameRules; items: PickItem[]; eligible: PickItem[]; names: string[]; selected: string; canSave: boolean; open: boolean;
    ontoggle: (open: boolean) => void; onchange: (next: GameRules) => void;
    onpick: (name: string) => void; onsave: () => void; onsaveas: (name: string) => Promise<boolean>; ondelete: () => Promise<boolean>; onreset: () => void; onrevert: () => void;
    locked: boolean; sourceName?: string; custom?: boolean; // custom: the visitor's own list, no categories, decaf or profiles
  } = $props();
  const coffee = $derived(kind === 'coffee');
  const def = $derived(KINDS[kind]);
  const rules = $derived(game as PickRules); // the coffee-only fields are read only where `coffee`
  // The crit lists offer what is in play: an archived brewer only when archived ones are.
  const critItems = $derived(coffee ? items : (items as PickBrewer[]).filter((b) => (game as BrewerRules).archived || !b.archived));

  // What the brewer pool rules let in, crits aside (a specific crit brewer sits on the board, not out of play).
  const inPlay = $derived.by(() => {
    if (coffee || custom) return 0;
    const r = resolveBrewers(items as PickBrewer[], { ...(game as BrewerRules), critSuccessOn: false, critFailOn: false }, new Set());
    return r.pool.length + r.sittingOut.length;
  });

  // The visitor's copy of these rules is named for where they came from: the loaded profile, else "Pick for me", plus the owner.
  const copyName = () => {
    const tail = ` (${page.params.username})`;
    return `${(sourceName || 'Pick for me').slice(0, Math.max(1, MAX_NAME - tail.length))}${tail}`.slice(0, MAX_NAME);
  };
  // Inline profile prompts (no window.prompt): naming a new profile, confirming an overwrite or a delete.
  let step = $state<'idle' | 'naming' | 'overwrite' | 'delete'>('idle');
  let nameInput = $state('');
  const cleaned = $derived(cleanName(nameInput));
  // A failed save keeps the prompt and the typed name; the note says why.
  async function saveNamed() {
    if (cleaned && (await onsaveas(cleaned))) { step = 'idle'; nameInput = ''; }
  }
  function submitName() {
    if (!cleaned) return;
    if (names.includes(cleaned)) step = 'overwrite';
    else saveNamed();
  }
  async function removeSelected() {
    if (await ondelete()) step = 'idle';
  }

  // Focus the panel's Close button when it opens, and the opener when it closes; start beside the site sidebar.
  let toggleEl: HTMLButtonElement | undefined = $state();
  let closeEl: HTMLButtonElement | undefined = $state();
  let left = $state(0);
  let wasOpen = false;
  let byOutside = false;
  let panelEl: HTMLElement | undefined = $state();
  let phone = $state(false); // the phone overlay is a modal: aria-modal and Tab kept inside; the desktop side bar is not
  // The side bar (desktop) starts right of the site sidebar; a phone's modal is centred.
  const measure = () => (phone = window.innerWidth <= 640, left = window.innerWidth > 640 ? (document.querySelector('nav.site-sidebar')?.getBoundingClientRect().right ?? 0) : 0);
  // It slides out as it slid in; no motion on a phone or with reduced motion.
  const slide = () => ({ x: -416, duration: matchMedia('(min-width: 641px) and (prefers-reduced-motion: no-preference)').matches ? 200 : 0 });
  $effect(() => {
    if (open) {
      wasOpen = true;
      measure();
      addEventListener('scroll', measure, { passive: true });
      addEventListener('resize', measure);
      // The site sidebar collapsing or expanding moves this bar's left edge.
      const side = document.querySelector('nav.site-sidebar');
      const ro = side && new ResizeObserver(measure);
      if (side) ro!.observe(side);
      tick().then(() => closeEl?.focus());
      return () => (removeEventListener('scroll', measure), removeEventListener('resize', measure), ro?.disconnect());
    } else if (wasOpen) {
      wasOpen = false;
      if (byOutside) byOutside = false; // a click outside leaves focus on what was clicked
      else toggleEl?.focus();
    }
  });

  const CATEGORIES: [Category, string][] = [['open', 'Open'], ['backlog', 'Backlog'], ['frozen', 'Frozen']];
  const SORTS: [SortRule, string][] = [['urgency-desc', 'Urgency, high first'], ['urgency-asc', 'Urgency, low first'], ['name', 'A to Z'], ['category', 'By category']];
  const CUSTOM_SORTS: [SortRule, string][] = [['urgency-desc', 'List order'], ['urgency-asc', 'Reverse list order'], ['name', 'A–Z']];
  const BREWER_SORTS: [BrewerSort, string][] = [['unused-longest', 'Longest since last brewed'], ['recent', 'Most recently brewed'], ['most', 'Most brewed'], ['least', 'Least brewed'], ['name', 'A to Z'], ['type', 'By type']];
  // A typed brewer list keeps its order as "last brewed" (see `customBrewers`), so those sorts read as the list's.
  const CUSTOM_BREWER_SORTS: [BrewerSort, string][] = [['unused-longest', 'List order'], ['recent', 'Reverse list order'], ['name', 'A–Z']];
  const sorts = $derived<[string, string][]>(custom ? (coffee ? CUSTOM_SORTS : CUSTOM_BREWER_SORTS) : coffee ? SORTS : BREWER_SORTS);
  const ITERATIONS: [Iteration, string][] = [['asc', 'Sequential, ascending'], ['desc', 'Sequential, descending'], ['evens', 'Evens first, then odds'], ['odds', 'Odds first, then evens'], ['random', 'Random (fixed for the day)']];
  const FILLS: [Fill, string][] = [['wrap', 'Repeat from the beginning'], ['snake', 'Snake (1 to 20 and back)'], ['shuffle', 'Shuffle everything'], ['cross', 'Cross out (roll again)']];
  const GROUP_LABEL: Record<SortGroup, string> = { open: 'Open', backlog: 'Backlog', frozen: 'Frozen', decaf: 'Decaf' };

  const set = (patch: Partial<PickRules>) => onchange({ ...rules, ...patch });
  const setSort = (sort: string) => onchange({ ...game, sort } as GameRules); // each kind has its own sorts
  const toggleCategory = (c: Category, on: boolean) => set({ categories: CATEGORIES.map(([k]) => k).filter((k) => (k === c ? on : rules.categories.includes(k))) });
  const move = (i: number, d: number) => {
    const o = [...rules.categoryOrder];
    [o[i], o[i + d]] = [o[i + d], o[i]];
    set({ categoryOrder: o });
  };
  // A coffee sits in at most one crit: picking it in one list drops it from the other.
  const setCrit = (which: 'critSuccess' | 'critFail', ids: number[]) => {
    const other = which === 'critSuccess' ? 'critFail' : 'critSuccess';
    set({ [which]: ids, [other]: rules[other].filter((x) => !ids.includes(x)) });
  };

  const on = (which: 'critSuccess' | 'critFail') => (which === 'critSuccess' ? rules.critSuccessOn : rules.critFailOn);
  const mode = (which: 'critSuccess' | 'critFail') => (which === 'critSuccess' ? rules.critSuccessMode : rules.critFailMode);
  const setOn = (which: 'critSuccess' | 'critFail', v: boolean) => set(which === 'critSuccess' ? { critSuccessOn: v } : { critFailOn: v });
  const setMode = (which: 'critSuccess' | 'critFail', v: CritMode) => set(which === 'critSuccess' ? { critSuccessMode: v } : { critFailMode: v });

  // A click outside the desktop side bar closes it like Close (the opener returns focus). Not on the opener itself (it toggles), inside a popup or tooltip, or while a dialog is open; a phone's overlay has its own backdrop click.
  const onOutside = (e: MouseEvent) => {
    if (!open || window.innerWidth <= 640 || !(e.target instanceof Element) || !e.target.isConnected) return;
    if (e.target.closest('.rules-panel, .float-tip, .modal-backdrop, dialog') || toggleEl?.contains(e.target) || document.querySelector('dialog[open]')) return;
    byOutside = true;
    ontoggle(false);
  };
  // Escape closes the panel; on a phone Tab and Shift+Tab stay inside it (the same trap as the result pop-up), unless a dialog is on top.
  function onkey(e: KeyboardEvent) {
    if (!open || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') return ontoggle(false);
    if (e.key !== 'Tab' || !phone || !panelEl) return;
    const els = [...panelEl.querySelectorAll<HTMLElement>('button, input, select')].filter((el) => el.offsetParent && !el.matches(':disabled'));
    const [first, last] = [els[0], els[els.length - 1]];
    if (!first || !last) return;
    if (!panelEl.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
</script>

{#snippet crit(label: string, which: 'critSuccess' | 'critFail', spot: string)}
  <div class="crit">
    <label class="filter-value"><input type="checkbox" checked={on(which)} onchange={(e) => setOn(which, e.currentTarget.checked)} /> {label}</label>
    {#if on(which)}
      <div class="sub" role="radiogroup" aria-label={`${label} holds`}>
        <label class="filter-value"><input type="radio" name={`${which}-mode`} checked={mode(which) === 'spot'} onchange={() => setMode(which, 'spot')} /> The {def.one} in that spot ({spot})</label>
        <label class="filter-value"><input type="radio" name={`${which}-mode`} checked={mode(which) === 'specific'} onchange={() => setMode(which, 'specific')} /> Specific {def.many}</label>
        {#if which === 'critSuccess' && mode(which) === 'spot'}
          <label class="filter-value sub"><input type="checkbox" checked={rules.highestIsCrit} onchange={(e) => set({ highestIsCrit: e.currentTarget.checked })} /> <span>Highest number is crit success <span class="text-muted">when fewer than 20 {def.many}</span></span></label>
        {/if}
        {#if mode(which) === 'specific'}
          <CritPicker label={`${label} ${def.many}`} items={critItems} known={items} group={coffee && rules.groupBags} many={def.many} subs={`${def.subLabel.toLowerCase()}s`} selected={rules[which]} onchange={(ids) => setCrit(which, ids)} />
        {/if}
      </div>
    {/if}
  </div>
{/snippet}

<svelte:window onkeydown={onkey} onclick={onOutside} />

<button type="button" class="button button-secondary toggle" bind:this={toggleEl} aria-expanded={open} onclick={() => ontoggle(!open)}>Rules</button>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (Escape is handled on the window) -->
  <div class="modal-backdrop rules-backdrop" style:left="{left}px" onclick={(e) => e.target === e.currentTarget && window.innerWidth <= 640 && ontoggle(false)}>
    <section class="modal rules-panel" role="dialog" aria-modal={phone ? 'true' : undefined} aria-label="Rules" bind:this={panelEl} in:fly={slide()} out:fly={slide()}>
      <header class="bar">
        <h3>Rules</h3>
        <button type="button" class="button button-secondary" bind:this={closeEl} onclick={() => ontoggle(false)}>Close</button>
      </header>
      <fieldset class="body" disabled={locked}>
        <fieldset>
          <legend>Pool</legend>
          {#if coffee && !custom}
          <div class="line">
            {#each CATEGORIES as [k, label] (k)}
              <label class="filter-value"><input type="checkbox" checked={rules.categories.includes(k)} onchange={(e) => toggleCategory(k, e.currentTarget.checked)} /> {label}</label>
            {/each}
          </div>
          <label class="filter-value"><input type="checkbox" checked={rules.includeDecaf} onchange={(e) => set({ includeDecaf: e.currentTarget.checked })} /> Include decaf</label>
          <label class="filter-value sub"><input type="checkbox" checked={rules.includeFrozenDecaf} disabled={!rules.includeDecaf} onchange={(e) => set({ includeFrozenDecaf: e.currentTarget.checked })} /> Include frozen decaf</label>
          {/if}
          {#if coffee}
          <label class="filter-value"><input type="checkbox" checked={rules.groupBags} onchange={(e) => set({ groupBags: e.currentTarget.checked })} /> <span>Group bags of the same coffee <span class="text-muted">(open bag first)</span></span></label>
          {/if}
          {#if !coffee && !custom}
            <BrewerPool rules={game as BrewerRules} brewers={items as PickBrewer[]} {inPlay} {onchange} />
          {/if}
          <label class="field">Sort
            <select class="ctl-select" value={rules.sort} onchange={(e) => setSort(e.currentTarget.value)}>
              {#each sorts as [k, label] (k)}<option value={k}>{label}</option>{/each}
            </select>
          </label>
          {#if coffee && rules.sort === 'category' && !custom}
            <ol class="order" aria-label="Category order">
              {#each rules.categoryOrder as g, i (g)}
                <li>
                  <span>{GROUP_LABEL[g]}</span>
                  <button type="button" class="button button-secondary" disabled={i === 0} aria-label={`Move ${GROUP_LABEL[g]} up`} onclick={() => move(i, -1)}>Up</button>
                  <button type="button" class="button button-secondary" disabled={i === rules.categoryOrder.length - 1} aria-label={`Move ${GROUP_LABEL[g]} down`} onclick={() => move(i, 1)}>Down</button>
                </li>
              {/each}
            </ol>
          {/if}
          {#if coffee}
          <div class="line" role="radiogroup" aria-label="More than 20 coffees">
            <label class="filter-value"><input type="radio" name="over20" checked={rules.over20 === 'first20'} onchange={() => set({ over20: 'first20' })} /> First 20</label>
            <label class="filter-value"><input type="radio" name="over20" checked={rules.over20 === 'byHand'} onchange={() => set({ over20: 'byHand' })} /> Exclude specific coffees</label>
          </div>
          {#if rules.over20 === 'byHand'}
            <CritPicker label="Excluded coffees" group={rules.groupBags} requireSearch items={eligible} known={items} selected={rules.excluded} onchange={(ids) => set({ excluded: ids })} />
          {/if}
          {/if}
        </fieldset>

        <fieldset>
          <legend>Crits</legend>
          {@render crit('Crit fail', 'critFail', '#1')}
          {@render crit('Crit success', 'critSuccess', '#20')}
        </fieldset>

        <fieldset>
          <legend>D20 numbering</legend>
          <label class="field">Order
            <select class="ctl-select" value={rules.iteration} onchange={(e) => set({ iteration: e.currentTarget.value as Iteration })}>
              {#each ITERATIONS as [k, label] (k)}<option value={k}>{label}</option>{/each}
            </select>
          </label>
          <label class="field">Fewer {def.many} than numbers
            <select class="ctl-select" value={rules.fill} onchange={(e) => set({ fill: e.currentTarget.value as Fill })}>
              {#each FILLS as [k, label] (k)}<option value={k}>{label}</option>{/each}
            </select>
          </label>
          <label class="filter-value"><input type="checkbox" checked={rules.fillEnds} onchange={(e) => set({ fillEnds: e.currentTarget.checked })} /> Normal 1 and 20 take part in the fill</label>
          <label class="filter-value"><input type="checkbox" checked={rules.repeats} onchange={(e) => set({ repeats: e.currentTarget.checked })} /> Repeats ({coffee ? 'a brewed coffee' : 'a used brewer'} stays in play)</label>
        </fieldset>

        {#if custom}
          <button type="button" class="button button-ghost" onclick={onreset}>Reset to defaults</button>
        {:else}
        <fieldset class="profiles">
          <legend>Profiles</legend>
          <label class="field">Profile
            <select class="ctl-select" aria-label="Profile" value={selected} onchange={(e) => onpick(e.currentTarget.value)}>
              <option value="">{names.length ? 'Choose a profile' : 'No profiles yet'}</option>
              {#each names as n (n)}<option value={n}>{n}</option>{/each}
            </select>
          </label>
          <div class="actions">
            <button type="button" class="button button-success" disabled={!canSave} onclick={onsave}>Save</button>
            <button type="button" class="button button-danger" disabled={!canSave} onclick={onrevert}>Revert</button>
            <button type="button" class="button button-success" onclick={() => (step = 'naming')}>Save as…</button>
            <button type="button" class="button button-danger" disabled={!selected} onclick={() => (step = 'delete')}>Delete</button>
            <button type="button" class="button button-ghost wide" onclick={onreset}>Reset to defaults</button>
            {#if showCopyButton(page.data)}
              <CopyDialog class="button wide" label="Copy to my account" done="Copied to your Pick for me" body={() => ({ kind: 'pick', ...(coffee ? {} : { pick: 'brewer' }), rules: $state.snapshot(game) })} name={copyName} />
            {/if}
          </div>
          {#if step === 'naming'}
            <div class="actions">
              <input class="search-input name" type="text" maxlength="40" placeholder="Profile name" aria-label="Profile name" bind:value={nameInput} onkeydown={(e) => e.key === 'Enter' && submitName()} />
              <button type="button" class="button" disabled={!cleaned} onclick={submitName}>Save</button>
              <button type="button" class="button button-secondary" onclick={() => (step = 'idle')}>Cancel</button>
            </div>
          {:else if step === 'overwrite'}
            <div class="actions" role="alert">
              <span>Overwrite "{cleaned}"?</span>
              <button type="button" class="button" onclick={saveNamed}>Overwrite</button>
              <button type="button" class="button button-secondary" onclick={() => (step = 'naming')}>Back</button>
            </div>
          {:else if step === 'delete'}
            <div class="actions" role="alert">
              <span>Delete "{selected}"?</span>
              <button type="button" class="button button-danger" onclick={removeSelected}>Delete</button>
              <button type="button" class="button button-secondary" onclick={() => (step = 'idle')}>Cancel</button>
            </div>
          {/if}
        </fieldset>
        {/if}
      </fieldset>
    </section>
  </div>
{/if}

<style>
  /* Desktop: a left side bar over the page (no backdrop, the game stays usable). Phone: the shared centred modal. */
  .toggle { padding-block: 0.4rem; min-width: 5.25rem; margin: 0; } /* the Game buttons' size (.tab-group button, .group-field in PickForMe) */
  .bar { display: flex; justify-content: space-between; align-items: center; gap: var(--space-2); margin-bottom: var(--space-2); }
  .bar h3 { margin: 0; }
  @media (min-width: 641px) {
    .rules-backdrop { background: none; justify-content: flex-start; align-items: stretch; padding: 0; pointer-events: none; }
    .rules-panel { pointer-events: auto; width: min(26rem, 90vw); max-height: none; height: 100%; border-radius: 0 var(--radius) var(--radius) 0; box-shadow: var(--shadow-hover); border-right: 1px solid var(--color-border); }
  }
  fieldset.body { border: 0; padding: 0; margin: 0; min-width: 0; display: grid; gap: var(--space-2); }
  fieldset { border: 1px solid var(--color-border); border-radius: var(--radius); padding: var(--space-2) var(--space-3); margin: 0; display: grid; gap: var(--space-1); min-width: 0; }
  legend { font-weight: 600; padding: 0 var(--space-2); }
  .line { display: flex; flex-wrap: wrap; gap: 0 var(--space-4); align-items: center; }
  label { display: inline-flex; gap: var(--space-2); align-items: center; min-height: 30px; cursor: pointer; }
  .field { display: grid; gap: var(--space-1); min-height: 0; }
  .field .ctl-select { width: 100%; }
  .sub { margin-left: var(--space-5); }
  .crit { display: grid; gap: var(--space-1); }
  .crit .sub { align-items: flex-start; } /* box left, label and hint right */
  .crit .sub .sub { margin-left: var(--space-5); }
  .crit .sub label { align-items: flex-start; } /* the box stays on the first line when the hint wraps */
  .order { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--space-1); }
  .order li { display: flex; gap: var(--space-2); align-items: center; }
  .order span { min-width: 5rem; }
  /* equal buttons in an even grid; a prompt row (name or confirm) keeps its own flow */
  .actions { display: grid; grid-template-columns: repeat(2, 1fr); gap: var(--space-2); align-items: center; }
  .actions :global(.button) { margin: 0; justify-content: center; }
  .name { margin: 0; min-width: 0; grid-column: 1 / -1; }
  .actions :global(.wide) { grid-column: 1 / -1; }
  .actions > span { grid-column: 1 / -1; }
  @media (max-width: 640px) { .name { min-height: 44px; font-size: 16px; } label { min-height: 44px; } .rules-panel :global(.ctl-select) { width: 100%; } .actions :global(.button), .bar :global(.button), .order :global(.button) { min-height: 44px; } }
</style>
