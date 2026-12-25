<script lang="ts">
  import { truncTip } from '#lib/components/labelTip.ts';
  import { keyOf as coffeeKey } from '#lib/pick/pool.ts';
  import type { PickCoffee, PickItem } from '#lib/pick/types.ts';

  // A searchable multi-select of coffees or brewers: chips of the picked ones (x removes), a filter box, and a list of checkboxes.
  let { label, items, known = items, selected, onchange, requireSearch = false, group = false, many = 'coffees', subs = 'roasters' }: { group?: boolean; requireSearch?: boolean; known?: PickItem[]; label: string; items: PickItem[]; selected: number[]; onchange: (ids: number[]) => void; many?: string; subs?: string } = $props();

  let query = $state('');
  const byName = (a: PickItem, b: PickItem) => a.name.localeCompare(b.name);
  // Bags of one coffee are one pick when grouped: one row per coffee, checked when any bag of it is selected (`known` resolves ids this list may not show).
  // Separate: each bag is its own row and pick.
  const keyOf = (c: PickItem) => (group ? coffeeKey(c as PickCoffee) : String(c.id)); // only coffees group
  const sorted = $derived([...items].sort(byName).filter((c, i, all) => all.findIndex((d) => keyOf(d) === keyOf(c)) === i));
  const visible = $derived(sorted.filter((c) => `${c.name} ${c.sub}`.toLowerCase().includes(query.trim().toLowerCase())));
  const keyById = $derived(new Map(known.map((c) => [c.id, keyOf(c)])));
  const pickedKeys = $derived(new Set(selected.flatMap((id) => keyById.get(id) ?? [])));
  const picked = $derived(sorted.filter((c) => pickedKeys.has(keyOf(c))));
  const full = (c: PickItem) => [c.sub, c.name].filter(Boolean).join(' · ');
  const toggle = (c: PickItem, on: boolean) => onchange(on ? [...selected, c.id] : selected.filter((x) => keyById.get(x) !== keyOf(c)));
  const selectVisible = () => onchange([...new Set([...selected, ...visible.map((c) => c.id)])]);
</script>

<div class="picker" role="group" aria-label={label}>
  <span class="head">{label} <span class="text-muted">({picked.length} picked)</span></span>
  <input type="search" class="search-input search" placeholder={`Search ${many} or ${subs}`} aria-label={`Search ${label}`} bind:value={query} />
  <div class="bulk">
    <button type="button" class="button button-secondary" onclick={selectVisible} disabled={visible.length === 0 || (requireSearch && !query.trim())}>Select all{query ? ' shown' : ''}</button>
    <button type="button" class="button button-secondary" onclick={() => onchange([])} disabled={selected.length === 0}>Deselect all</button>
  </div>
  <!-- a table-like list: the coffee left, its roaster flush right (the site's filter-value row) -->
  <ul class="list">
    {#each visible as c (c.id)}
      <li><label class="filter-value"><input type="checkbox" checked={pickedKeys.has(keyOf(c))} onchange={(e) => toggle(c, e.currentTarget.checked)} /> <span class="nm" use:truncTip>{c.name}</span> {#if (c as { archived?: boolean }).archived}<span class="badge badge-neutral">Archived</span>{/if} <span class="filter-value-count roaster" use:truncTip>{c.sub}</span></label></li>
    {:else}
      <li class="text-muted">No match.</li>
    {/each}
  </ul>
  <!-- under the list, so picking never pushes the list down -->
  {#if picked.length}
    <ul class="chips" aria-label={`Picked ${many}`}>
      {#each picked as c (c.id)}
        <li class="chip"><span class="chip-text" use:truncTip={full(c)}>{full(c)}</span><button type="button" aria-label={`Remove ${full(c)}`} onclick={() => toggle(c, false)}>×</button></li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .picker { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); min-width: 0; }
  .head { font-weight: 600; }
  .chips { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-1); }
  .chip { max-width: 100%; display: inline-flex; align-items: center; gap: var(--space-1); padding: 0 0 0 var(--space-2); border-radius: 999px; background: color-mix(in srgb, var(--color-accent) 18%, transparent); font-size: 0.85rem; }
  .chip-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chip button { flex: none; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; min-width: 28px; min-height: 28px; }
  .search { box-sizing: border-box; margin-bottom: 0; }
  .bulk { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-2); }
  .bulk :global(.button) { margin: 0; justify-content: center; }
  .list { list-style: none; margin: 0; padding: 0; max-height: 12rem; overflow: auto; }
  .list label { min-height: 32px; }
  .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .roaster { flex: none; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: right; }
  @media (max-width: 640px) { .search { min-height: 44px; font-size: 16px; } .chip button { min-width: 44px; min-height: 44px; } .list label { min-height: 44px; } .bulk :global(.button) { min-height: 44px; } }
</style>
