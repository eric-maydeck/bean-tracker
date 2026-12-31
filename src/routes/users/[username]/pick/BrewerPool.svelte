<script lang="ts">
  import { onDestroy } from 'svelte';
  import { page } from '$app/state';
  import FloatTip from '#lib/components/FloatTip.svelte';
  import StickyTipBody from '#lib/components/StickyTipBody.svelte';
  import TipBody from '#lib/components/TipBody.svelte';
  import { brewerTypes, materialRow, parseBrewerRules, type BrewerRules, type BrewerSection, type GroupKey, type PickBrewer, type ValueRow } from '#lib/pick/brewers.ts';
  import { linkable, R } from '#lib/paths.ts';
  import { StickyTip } from '#lib/stickyTip.ts';
  import CritPicker from './CritPicker.svelte';

  // Which brewers are in play (#307): all, by type and value, or hand-picked. The rules keep what is switched off.
  let { rules, brewers, inPlay, onchange }: { rules: BrewerRules; brewers: PickBrewer[]; inPlay: number; onchange: (next: BrewerRules) => void } = $props();

  const MODES: [BrewerRules['mode'], string][] = [['all', 'All'], ['type', 'By type'], ['specific', 'Specific brewers']];
  const NAMES: Record<BrewerSection, string> = { drippers: 'Drippers', machines: 'Machines', brewers: 'Brewers' };
  const listed = $derived(brewers.filter((b) => rules.archived || !b.archived));
  const types = $derived(brewerTypes(brewers, rules));
  const material = $derived(materialRow(brewers, rules));
  // Through the parser for its fixed key and type order, and lists sorted here: off then on again is no change to the loaded profile.
  const set = (patch: Partial<BrewerRules>) => onchange(parseBrewerRules({ ...rules, ...patch }));

  const toggleType = (section: BrewerSection, on: boolean) =>
    set({ typesOff: on ? rules.typesOff.filter((s) => s !== section) : [...rules.typesOff, section] });
  function toggleValue(key: GroupKey, value: string) {
    const off = rules.valuesOff[key] ?? [];
    const next = off.includes(value) ? off.filter((v) => v !== value) : [...off, value].sort();
    set({ valuesOff: { ...rules.valuesOff, [key]: next } }); // the parser drops an empty list
  }

  // The sticky tip (ui-rules 54) of a type with no brewers: why it is off, and the way to the gear page.
  let tipFor = $state<BrewerSection | null>(null);
  const st = new StickyTip(() => (tipFor = null));
  const anchors: Partial<Record<BrewerSection, HTMLElement>> = $state({});
  onDestroy(st.keep);
  const hover = (s: BrewerSection) => { if (st.pinned && tipFor !== s) return; st.keep(); tipFor = s; };
  const pin = (s: BrewerSection) => { st.keep(); tipFor = s; st.pinned = true; };
  const gearHref = $derived(linkable(page.data.visible, R.gear) ? `${page.data.home}${R.gear}` : undefined);
  // Escape closes the tip first, not the panel under it.
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && tipFor) { e.stopPropagation(); st.close(); } };
</script>

<svelte:document onclick={(e) => tipFor && !(e.target as Element).closest('.type.off') && st.close()} />

{#snippet valueChips(row: ValueRow, name: string)}
  <div class="values">
    <span>{row.label}</span>
    <div class="chips" role="group" aria-label={name}>
      {#each row.values as v (v.value)}
        <button type="button" class="toggle-chip" aria-pressed={v.on} onclick={() => toggleValue(row.key, v.value)}>{v.label} {v.count}</button>
      {/each}
    </div>
  </div>
{/snippet}

<span class="text-muted">{inPlay} of {listed.length} in play</span>
<div class="line" role="radiogroup" aria-label="Which brewers are in play">
  {#each MODES as [mode, label] (mode)}
    <label class="filter-value"><input type="radio" name="brewer-mode" checked={rules.mode === mode} onchange={() => set({ mode })} /> {label}</label>
  {/each}
</div>

{#if rules.mode === 'type'}
  {#each types as t (t.section)}
    {#if t.count}
      <label class="filter-value"><input type="checkbox" checked={t.on} onchange={(e) => toggleType(t.section, e.currentTarget.checked)} /> <span>{NAMES[t.section]} <span class="text-muted">{t.count}</span></span></label>
      {#if t.on}
        {#each t.rows as row (row.key)}
          {@render valueChips(row, `${NAMES[t.section]} ${row.label.toLowerCase()}`)}
        {/each}
      {/if}
    {:else}
      <!-- svelte-ignore a11y_no_static_element_interactions (the tip's hover and focus area; the checkbox inside is the control) -->
      <div class="type off" onkeydown={onKey} onfocusout={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node) && st.close()}>
        <label class="filter-value" bind:this={anchors[t.section]} onpointerenter={(e) => e.pointerType === 'mouse' && hover(t.section)} onpointerleave={(e) => e.pointerType === 'mouse' && !st.pinned && st.later()}>
          <!-- aria-disabled, not disabled, so it takes focus and its tip (the reason) is reachable; preventDefault keeps it unticked -->
          <input type="checkbox" checked={false} aria-disabled="true" aria-describedby={tipFor === t.section ? 'brewer-type-tip' : undefined}
            onclick={(e) => (e.preventDefault(), pin(t.section))} onfocus={(e) => e.currentTarget.matches(':focus-visible') && hover(t.section)} />
          <span>{NAMES[t.section]} 0</span>
        </label>
        {#if tipFor === t.section && anchors[t.section]}
          <FloatTip id="brewer-type-tip" anchor={anchors[t.section]!} onclose={st.close}>
            <StickyTipBody sticky={st} href={gearHref} linkText={page.data.canEdit ? 'See your gear' : 'See the gear page'}>
              <TipBody tip={{ title: `No ${t.section} found.`, lines: ['Gear shows up once a brew uses it.'] }} />
            </StickyTipBody>
          </FloatTip>
        {/if}
      </div>
    {/if}
  {/each}
  {#if material}<div class="shared">{@render valueChips(material, 'Material')}</div>{/if}
{:else if rules.mode === 'specific'}
  <CritPicker label="Brewers in play" items={listed} known={brewers} many="brewers" subs="brands" selected={rules.specific} onchange={(ids) => set({ specific: ids.toSorted((a, b) => a - b) })} />
{/if}
<label class="filter-value"><input type="checkbox" checked={rules.archived} onchange={(e) => set({ archived: e.currentTarget.checked })} /> Include archived brewers</label>

<style>
  label { display: inline-flex; gap: var(--space-2); align-items: center; min-height: 30px; width: fit-content; cursor: pointer; }
  .line { display: flex; flex-wrap: wrap; gap: 0 var(--space-4); align-items: center; }
  .values { display: grid; grid-template-columns: 4.5rem minmax(0, 1fr); gap: var(--space-2); align-items: baseline; margin-left: var(--space-5); }
  .values + .values { margin-top: var(--space-3); } /* rows sit clearly further apart than the chips in one */
  .shared { margin: var(--space-2) 0; }
  .shared .values { margin-left: 0; } /* for every checked type, so level with them */
  .chips { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  /* material is free text: a very long value wraps inside its chip */
  .chips .toggle-chip { width: auto; height: auto; min-height: 36px; max-width: 100%; white-space: normal; overflow-wrap: anywhere; padding: 0 var(--space-3); font: inherit; font-size: 0.85rem; color: inherit; }
  .chips .toggle-chip[aria-pressed='true'] { color: var(--color-accent-contrast); }
  .off label { color: var(--color-text-muted); cursor: not-allowed; }
  .off input { opacity: 0.5; cursor: not-allowed; }
  @media (max-width: 640px) { label, .chips .toggle-chip { min-height: 44px; } }
  @media (max-width: 419px) { .values { grid-template-columns: minmax(0, 1fr); gap: var(--space-1); } }
</style>
