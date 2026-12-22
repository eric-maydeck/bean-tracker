<script lang="ts">
  import { goto } from '$app/navigation';
  import Icon from '#lib/components/Icon.svelte';
  import { highlight, loadSearchRows, rankResults } from '#lib/coffeeSearchClient.ts';
  import { plainClick } from '#lib/copyLink.ts';
  import type { SearchRow } from '#lib/coffeeSearch.ts';

  // `nav`/`page`: results in a top-layer popover under the box (nothing clips it). `rail`/`drawer`: results in flow below the box,
  // inside the panel that holds it. Only `rail` takes focus on open, and only with a hover pointer: the collapsed rail also shows on touch tablets, where focus pops the keyboard (ui.md).
  let { home, placement, autofocus = false, typing = $bindable(false), onescape }: {
    home: string; placement: 'nav' | 'rail' | 'drawer' | 'page'; autofocus?: boolean; typing?: boolean; onescape?: () => void;
  } = $props();

  const id = $props.id();
  const floating = $derived(placement === 'nav' || placement === 'page');
  let q = $state('');
  let open = $state(false);
  let rows = $state<SearchRow[] | null>(null);
  let failed = $state(false);
  let active = $state(-1);
  let root: HTMLElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  let pop: HTMLElement | undefined = $state();

  const text = $derived(q.trim());
  const res = $derived(rows && text ? rankResults(rows, text) : null);
  const showList = $derived(open && text !== '');
  $effect(() => { typing = placement === 'drawer' && showList; });
  const seeAll = $derived(`${home}/coffees?status=all&q=${encodeURIComponent(text)}`);
  const href = (r: SearchRow) => `${home}/coffees/${r.slug}`;

  async function load() {
    failed = false;
    try { rows = await loadSearchRows(home); } catch { failed = !rows; }
  }
  function focused() { open = true; load(); }

  function place() {
    if (!floating || !pop || !root) return;
    const r = root.getBoundingClientRect();
    const w = Math.min(380, innerWidth - 16);
    pop.style.top = `${r.bottom + 6}px`;
    pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
    pop.style.width = `${w}px`;
  }
  $effect(() => {
    if (!floating || !pop) return;
    if (showList) { if (!pop.matches(':popover-open')) pop.showPopover(); place(); }
    else if (pop.matches(':popover-open')) pop.hidePopover();
  });
  $effect(() => {
    if (autofocus && matchMedia('(hover: hover)').matches) input?.focus({ preventScroll: true });
  });

  function close() { open = false; active = -1; }
  function pick(r: SearchRow) { close(); q = ''; goto(href(r)); }
  function onkey(e: KeyboardEvent) {
    const n = res?.shown.length ?? 0;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!showList) { open = true; return; }
      if (!n) return;
      e.preventDefault();
      active = e.key === 'ArrowDown' ? (active + 1) % n : (active - 1 + n) % n;
      document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (showList && active >= 0 && res?.shown[active]) pick(res.shown[active]);
      else if (text) { close(); goto(seeAll); }
    } else if (e.key === 'Escape') {
      if (showList) { e.preventDefault(); close(); }
      else if (q) { e.preventDefault(); q = ''; }
      else onescape?.();
    }
  }
  function outside(e: PointerEvent) {
    const t = e.target as Node;
    if (open && !root?.contains(t) && !pop?.contains(t)) close();
  }
</script>

<svelte:window onpointerdown={outside} onresize={place} onscroll={place} />

<div class="coffee-search {placement}" bind:this={root}>
  <div class="box">
    <Icon name="magnifying-glass" />
    <input bind:this={input} bind:value={q} type="text" role="combobox" placeholder="Search coffees" aria-label="Search coffees" autocomplete="off" autocapitalize="off" spellcheck="false"
      aria-expanded={showList} aria-controls="{id}-list" aria-autocomplete="list" aria-activedescendant={showList && active >= 0 ? `${id}-${active}` : undefined}
      onfocus={focused} onclick={() => (open = true)} oninput={() => { open = true; active = -1; place(); }} onkeydown={onkey} />
  </div>
  <div class="results" class:flow={!floating} popover={floating ? 'manual' : undefined} bind:this={pop} hidden={!floating && !showList}>
    <div id="{id}-list" role="listbox" aria-label="Coffee results">
    {#if failed}
      <p class="note" role="status">Search isn't available right now.</p>
    {:else if !res}
      <p class="note" role="status">Searching…</p>
    {:else if !res.shown.length}
      <p class="note" role="status">No coffees match "{text}".</p>
    {:else}
      {#each res.shown as r, i (r.slug)}
        <a id="{id}-{i}" class="result" class:hl={i === active} role="option" aria-selected={i === active} href={href(r)} onclick={(e) => { if (!plainClick(e)) return; e.preventDefault(); pick(r); }} onpointermove={() => (active = i)}>
          <span class="thumb" style:background-color={r.image?.fill}>{#if r.image}<img src={r.image.src} alt="" loading="lazy" />{/if}</span>
          <span class="txt">
            <span class="nm">{#each highlight(r.coffee_name, text) as s}{#if s.m}<mark>{s.t}</mark>{:else}{s.t}{/if}{/each}</span>
            <span class="meta">{#each highlight([r.roaster, r.origin, r.processing].filter(Boolean).join(' · '), text) as s}{#if s.m}<mark>{s.t}</mark>{:else}{s.t}{/if}{/each}</span>
          </span>
          {#if r.status === 'archive'}<span class="badge badge-fresh">Archive</span>{:else if r.status === 'open'}<span class="badge badge-warm">Open</span>{:else}<span class="badge badge-neutral">Backlog</span>{/if}
        </a>
      {/each}
    {/if}
    </div>
    {#if res?.shown.length}<a class="all" href={seeAll} onclick={close}>See all {res.total} in Coffees &rarr;</a>{/if}
  </div>
</div>

<style>
  .coffee-search { position: relative; min-width: 0; }
  .box {
    display: flex; align-items: center; gap: var(--space-2); box-sizing: border-box; min-height: 2.25rem; padding: 0 var(--space-3);
    border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface); color: var(--color-text-muted);
  }
  .coffee-search.page { flex: 1; display: flex; flex-direction: column; } /* fills its row so the box lines up with Back and Share */
  .page .box { flex: 1; }
  .box:focus-within { border-color: var(--color-accent); }
  .box :global(.icon) { width: 1.05rem; height: 1.05rem; flex: none; }
  input { flex: 1; min-width: 0; border: 0; background: none; color: var(--color-text); font: inherit; font-size: 0.875rem; padding: var(--space-2) 0; }
  input:focus-visible { outline: none; }
  @media (max-width: 640px) { .box { min-height: 44px; } input { font-size: 16px; } } /* 16px stops iOS input zoom */

  .results { box-sizing: border-box; padding: var(--space-2); color: var(--color-text); }
  .results:popover-open {
    position: fixed; inset: auto; margin: 0; max-height: min(70vh, 34rem); overflow-y: auto; overscroll-behavior: contain;
    border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface); box-shadow: var(--shadow-hover);
  }
  .results.flow { margin-top: var(--space-2); padding: 0; }
  .results[hidden] { display: none; }
  .note { margin: 0; padding: var(--space-3); color: var(--color-text-muted); font-size: 0.875rem; }
  .result {
    display: grid; grid-template-columns: 40px minmax(0, 1fr) auto; gap: var(--space-3); align-items: center; padding: var(--space-2);
    border-radius: var(--radius); color: var(--color-text); text-decoration: none; min-height: 44px; box-sizing: border-box;
  }
  .result.hl { background: color-mix(in srgb, var(--color-accent) 12%, transparent); }
  .thumb { width: 40px; height: 40px; border-radius: 6px; overflow: hidden; background: var(--color-border); }
  .thumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .txt { display: flex; flex-direction: column; min-width: 0; line-height: 1.3; }
  .nm { font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { color: var(--color-text-muted); font-size: 0.8rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  mark { background: none; color: var(--color-accent); font-weight: 800; }
  .all {
    display: flex; align-items: center; min-height: 44px; margin-top: var(--space-1); padding: 0 var(--space-2); border-top: 1px solid var(--color-border);
    color: var(--color-accent); font-weight: 700; text-decoration: none;
  }
  .all:hover { text-decoration: underline; }
</style>
