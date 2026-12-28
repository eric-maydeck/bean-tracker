<!-- A grinder's burr sets and dated default, inside the gear edit form. It saves nothing: the form's Save posts `g` and `newSets`.
     Every history rule is in burrHistory.ts. -->
<script lang="ts" module>
  // `prefill`: what an added set's fields started as (the grinder's), so untouched ones aren't saved as typed.
  export type NewSet = { name: string; values: Record<string, string | number | null>; prefill?: Record<string, string | number | null> };
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { page } from '$app/state';
  import { BURR_KEYS, KIND_FIELDS } from '#lib/gear.ts';
  import { defaultOn, periods, stockListed, withDefault, withFrom, withoutPeriod, withoutSet, withoutStock, withStockNamed, type BurrDefault, type GrinderBurrs } from '#lib/burrHistory.ts';
  import { formatDate } from '#lib/formatDate.ts';
  import Icon from '#lib/components/Icon.svelte';
  import TipBody from '#lib/components/TipBody.svelte';
  import { labelTip } from '#lib/components/labelTip.ts';
  import { placeTip } from '#lib/components/modeTip.ts';

  let { g = $bindable(), newSets = $bindable(), saved, grinder, ticked, all, today, own, shown, unreadable, ask, opencard }: {
    g: GrinderBurrs; newSets: NewSet[]; saved: GrinderBurrs; grinder: string;
    ticked: string[]; // sets ticked on this grinder's brews: they stay
    all: { name: string; key: string }[]; // every burr set with a card
    today: string;
    own: () => NewSet['values']; // the grinder's own four burr fields: what stock burrs are
    shown: () => NewSet['values']; // the four showing on the form: what a new set starts with
    unreadable: () => boolean; // the grinder's Burr size holds letters
    ask: (title: string, text: string, yes: string, run: () => void) => void;
    opencard: (key: string) => void;
  } = $props();

  const home = $derived(page.data.home);
  const STOCK = 'Stock burrs';
  const BAD_SIZE = 'Burr size must be a number';
  const label = (n: string | null) => n ?? STOCK;
  const fields = KIND_FIELDS.burrs.filter((f) => (BURR_KEYS as readonly string[]).includes(f.key));
  // What a new set takes from the grinder's four: a set has no Burr name of its own.
  const ofSet = (v: NewSet['values']) => Object.fromEntries(fields.map((f) => [f.key, v[f.key] ?? null]));
  const day = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);

  // `base` holds the list edits. A pending default (`change`) or a history date being typed (`edit`) sits on top of it.
  let base = $state<GrinderBurrs>(untrack(() => $state.snapshot(saved)));
  let change = $state<{ burrs: string | null; all: boolean; from: string } | null>(null);
  let edit = $state<{ i: number; until: string } | null>(null); // history row `i` and the last day typed for it
  let issue = $state(''); // why the last click did nothing
  const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
  // Why a typed start date can't be used yet, else null.
  const dateProblem = (d: string) => (!isDate(d) ? 'Default needs a real date' : d > today ? "Default can't start in the future" : null);
  const latest = $derived(base.history.at(-1)?.from ?? undefined);
  const changeProblem = () => (!change || change.all ? null : dateProblem(change.from) ?? (latest && change.from < latest ? 'Default dates must stay in order' : null));
  // The days a row's last day must stay between: from its own first day to two before the period after next.
  const bounds = (i: number) => {
    const p = periods(base.history), after = p[i + 2]?.from;
    return { min: p[i].from ?? undefined, max: after ? day(after, -2) : day(today, -1) };
  };
  const editProblem = () => {
    if (!edit) return null;
    const { min, max } = bounds(edit.i);
    return dateProblem(isDate(edit.until) ? day(edit.until, 1) : '') ?? ((min && edit.until < min) || edit.until > max ? 'Default dates must stay in order' : null);
  };
  const edited = (history: BurrDefault[]) => (edit && !editProblem() ? withFrom(history, edit.i + 1, day(edit.until, 1)) : history);
  const staged = $derived.by((): GrinderBurrs => {
    let history = edited(base.history);
    if (change && !changeProblem()) history = withDefault(history, change.burrs, change.all ? null : change.from);
    return { sets: base.sets, history };
  });
  $effect(() => { g = staged; });
  // Puts the history editor's date into `base` and closes it; false, with the reason shown, while the date can't be used.
  function settle(): boolean {
    issue = editProblem() ?? '';
    if (issue) return false;
    base = { sets: base.sets, history: edited(base.history) };
    edit = null;
    return true;
  }
  // For history-row edits, which work on the rows as shown: the pending default becomes part of the history.
  function fold(): boolean {
    issue = changeProblem() ?? '';
    if (issue || !settle()) return false;
    base = $state.snapshot(staged);
    change = null;
    return true;
  }

  const chosen = $derived(change ? change.burrs : defaultOn(staged.history, today));
  function choose(burrs: string | null, input: HTMLInputElement) {
    // A set as the default hides the grinder's own fields, so it is refused too while they are unreadable.
    if ((burrs !== null && blocked()) || !settle()) {
      // Put the checked radio back where it was.
      input.checked = false;
      for (const r of root!.querySelectorAll<HTMLInputElement>('input[name="burr-default"]')) if (r.getAttribute('aria-label') === `Default: ${label(chosen)}`) r.checked = true;
      return;
    }
    change = burrs === defaultOn(base.history, today) ? null
      : { burrs, all: change?.all ?? !base.history.length, from: change?.from ?? today };
  }

  // The periods before the current one.
  const past = $derived.by(() => {
    const p = periods(staged.history);
    return p.slice(0, -1).map((e, i) => ({ ...e, next: p[i + 1] }));
  });
  const periodLine = (p: (typeof past)[number]) => `${label(p.burrs)}${p.from ? ` from ${formatDate(p.from)}` : ''} until ${formatDate(day(p.next.from!, -1))}`;
  function toggleEdit(i: number) {
    const open = edit?.i === i;
    if (fold() && !open) edit = { i, until: day(periods(base.history)[i + 1].from!, -1) };
  }
  function removePeriod(i: number) {
    const go = () => {
      issue = changeProblem() ?? '';
      if (issue) return;
      edit = null; // its date goes with the period
      if (fold()) base = { sets: base.sets, history: withoutPeriod(base.history, i) };
    };
    const p = periods(staged.history);
    if (p[i].burrs === null) ask('Remove stock burrs?', `Brews on stock burrs will count under ${p[i + 1].burrs}.`, 'Remove', go);
    else go();
  }

  // Stock burrs can't be named or removed while their size is unreadable: the field would be hidden with it.
  function blocked(): boolean {
    const bad = unreadable();
    if (bad) issue = BAD_SIZE;
    return bad;
  }

  // Add a burr set, or name the stock burrs: one of the person's sets, or a new name.
  let picking = $state<'add' | 'name' | null>(null);
  let choice = $state('');
  let draft = $state('');
  // Naming can also pick a set already on this grinder, unsaved ones included.
  const others = $derived(picking === 'name' ? [...new Set([...all.map((s) => s.name), ...staged.sets])]
    : all.map((s) => s.name).filter((n) => !staged.sets.includes(n)));
  const typed = () => (choice || draft).trim();
  function pick(mode: typeof picking) {
    picking = mode;
    choice = draft = issue = '';
  }
  // The button that opened the picker is gone: focus its select, or itself (never the text box: phone keyboards).
  async function open(mode: 'add' | 'name') {
    pick(mode);
    if (mode === 'name') draft = String(own().burrName ?? ''); // the grinder's Burr name, as a start
    await tick();
    (root?.querySelector<HTMLElement>('.picker select') ?? root?.querySelector<HTMLElement>('.picker'))?.focus();
  }
  // Closing the picker puts focus on the new row or the button that opened it, not the page.
  async function close(to: string) {
    pick(null);
    await tick();
    root?.querySelector<HTMLElement>(to)?.focus();
  }
  function confirmPick() {
    const raw = typed(), mode = picking;
    if (!raw) return;
    // A name that differs only in capitals is the set the person already has.
    const name = [...staged.sets, ...all.map((s) => s.name), ...newSets.map((s) => s.name)].find((n) => n.trim().toLowerCase() === raw.toLowerCase()) ?? raw;
    if (mode === 'add' && !choice && staged.sets.includes(name)) { issue = `"${name}" is already on this grinder`; return; }
    if (mode === 'name' && (blocked() || !settle())) return;
    // Naming: the fields describe these very burrs. Adding: they are only a starting point.
    if (!all.some((s) => s.name === name) && !newSets.some((s) => s.name === name))
      newSets.push(mode === 'name' ? { name, values: ofSet(own()) } : { name, values: ofSet(shown()), prefill: ofSet(shown()) });
    if (mode === 'name') {
      base = withStockNamed(base, name);
      if (change && change.burrs === null) change.burrs = name;
    } else if (!base.sets.includes(name)) base = { sets: [...base.sets, name], history: base.history };
    void close(`input[data-set="${CSS.escape(name)}"]`);
  }

  function drop(name: string) {
    if (!settle()) return;
    base = withoutSet(base, name);
    newSets = newSets.filter((s) => s.name !== name);
    if (change?.burrs === name) change = null;
  }
  function remove(name: string) {
    if (!staged.history.some((e) => e.burrs === name)) return drop(name);
    ask(`Remove ${name}?`, `${name} is on ${grinder}. Those brews will count under the default before it.`, 'Remove', () => drop(name));
  }
  const first = $derived(staged.history.find((e) => e.burrs !== null)?.burrs ?? null); // the set that takes the stock days
  function removeStock() {
    if (blocked()) return;
    ask('Remove stock burrs?', `Brews on stock burrs will count under ${first}.`, 'Remove', () => {
      if (!settle()) return;
      base = { sets: base.sets, history: withoutStock(base.history) };
      if (change?.burrs === null) change = null;
      // Only the pending default names a set: taking stock off means it covers every brew.
      else if (change && !base.history.some((e) => e.burrs !== null)) change.all = true;
    });
  }

  let root: HTMLElement | undefined = $state();
  // What Save can't take yet, for the form's error spot.
  export function problem(): string | null {
    if (picking && typed()) return `Add or cancel "${typed()}" first`;
    const bad = [...(root?.querySelectorAll<HTMLInputElement>('input[type="number"]') ?? [])].some((i) => i.validity.badInput);
    return (bad ? BAD_SIZE : null) ?? changeProblem() ?? editProblem();
  }
  // Unsaved changes, named for the leave panel.
  export function changes(): string[] {
    const added = staged.sets.filter((s) => !saved.sets.includes(s)), removed = saved.sets.filter((s) => !staged.sets.includes(s));
    const was = defaultOn(saved.history, today);
    const same = JSON.stringify(saved.history.map((e) => [e.burrs, e.from])) === JSON.stringify(staged.history.map((e) => [e.burrs, e.from]));
    return [
      ...(added.length ? [`Burr sets: added ${added.join(', ')}`] : []),
      ...(removed.length ? [`Burr sets: removed ${removed.join(', ')}`] : []),
      ...(chosen !== was ? [`Default burrs: ${label(was)} → ${label(chosen)}`] : !same ? ['Burr history changed'] : []),
      ...(picking && typed() ? [`Burr sets: "${typed()}" not added`] : [])
    ];
  }
</script>

{#snippet radio(burrs: string | null)}
  <label class="set-default"><input type="radio" name="burr-default" aria-label="Default: {label(burrs)}" data-set={burrs} checked={chosen === burrs} onchange={(e) => choose(burrs, e.currentTarget)} /></label>
{/snippet}

{#snippet alert()}
  {#if issue}<p class="badge badge-urgent" role="alert">{issue}</p>{/if}
{/snippet}

<!-- The size field is the form's, outside this block: the alert about it goes when it changes. -->
<svelte:document oninput={(e) => { if ((e.target as Element).id === 'gear-burrSize') issue = ''; }} />

<div class="burr-sets" bind:this={root} oninput={() => (issue = '')}>
  {#if staged.sets.length}
    <div class="head">
      <span class="title">Burr sets
        <button type="button" class="mode-tip-button" popovertarget="gear-tip-burrSets" aria-label="About Burr sets" aria-describedby="gear-tip-burrSets"><Icon name="question" /></button>
      </span>
      <span class="default-head">Default</span>
    </div>
    <div class="mode-tip" id="gear-tip-burrSets" popover onbeforetoggle={placeTip}>
      <TipBody tip={{ title: 'Burr sets', lines: ['Brews count under the default unless you tick a burr set on the brew in Bean Conqueror.',
        "If you swap often, make your most-used set the default and tick only the others."] }} />
    </div>
    <ul class="sets">
      {#if stockListed(staged.history)}
        <li class="set-row">
          <span class="set-name">{STOCK}</span>
          <span class="set-actions">
            <button type="button" class="button button-secondary" data-pick="name" aria-label="Name {STOCK}" onclick={() => open('name')}>Name</button>
            {#if first}
              <button type="button" class="button button-danger" aria-label="Remove {STOCK}" onclick={removeStock}>Remove</button>
            {:else}
              <button type="button" class="button button-danger" aria-disabled="true" aria-label="Remove {STOCK}" use:labelTip={'Make a burr set the default first'}>Remove</button>
            {/if}
          </span>
          {@render radio(null)}
        </li>
      {/if}
      {#each staged.sets as name (name)}
        {@const card = all.find((s) => s.name === name)}
        {@const fresh = newSets.findIndex((s) => s.name === name)}
        <li class="set-row">
          {#if ticked.includes(name)}
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <span class="set-name ticked" tabindex="0" use:labelTip={'Ticked on brews with this grinder in Bean Conqueror'}>{name}</span>
          {:else}
            <span class="set-name">{name}</span>
          {/if}
          <span class="set-actions">
            {#if card}<a class="button button-secondary" href="{home}/gear?card={card.key}" onclick={(e) => { e.preventDefault(); opencard(card.key); }}>Open card</a>{/if}
            {#if !ticked.includes(name)}<button type="button" class="button button-danger remove" aria-label="Remove {name}" onclick={() => remove(name)}>Remove</button>{/if}
          </span>
          {@render radio(name)}
          {#if fresh >= 0}
            <div class="new-fields" role="group" aria-label={name}>
              {#each fields as f (f.key)}
                <div class="form-field">
                  <label for="gear-new-{fresh}-{f.key}">{f.label}{f.unit ? ` (${f.unit})` : ''}</label>
                  <input id="gear-new-{fresh}-{f.key}" bind:value={newSets[fresh].values[f.key]} type={f.type === 'number' ? 'number' : 'text'}
                    step={f.type === 'number' ? 'any' : undefined} inputmode={f.type === 'number' ? 'decimal' : undefined}
                    list={f.options ? `gear-new-opts-${f.key}` : undefined} autocomplete="off" />
                </div>
              {/each}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
    {#each fields as f (f.key)}
      {#if f.options}<datalist id="gear-new-opts-{f.key}">{#each f.options as o (o)}<option value={o}></option>{/each}</datalist>{/if}
    {/each}
  {/if}

  {#if picking}
    <div class="picker" tabindex="-1">
      {#if others.length}
        <div class="form-field">
          <label for="gear-burr-choice">Burr set</label>
          <select id="gear-burr-choice" bind:value={choice}>
            <option value="">New burr set</option>
            {#each others as n (n)}<option value={n}>{n}</option>{/each}
          </select>
        </div>
      {/if}
      {#if !choice}
        <div class="form-field">
          <label for="gear-burr-name">Name</label>
          <!-- Enter adds the set; it never submits the gear form. -->
          <input id="gear-burr-name" bind:value={draft} autocomplete="off" maxlength="200" onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmPick(); } }} />
        </div>
      {/if}
      <span class="pick-actions">
        <button type="button" class="button button-secondary" onclick={confirmPick}>{picking === 'name' ? 'Name' : 'Add'}</button>
        <button type="button" class="button button-secondary button-ghost" onclick={() => close(`[data-pick="${picking}"]`)}>Cancel</button>
      </span>
    </div>
    {@render alert()}
  {:else}
    <div class="open-buttons" data-button-row>
      {#if !staged.sets.length}<button type="button" class="button button-secondary" data-pick="name" onclick={() => open('name')}>Name these burrs</button>{/if}
      <button type="button" class="button button-secondary" data-pick="add" onclick={() => open('add')}>Add a burr set…</button>
    </div>
  {/if}

  {#if change}
    <div class="applies" role="radiogroup" aria-label="Default applies">
      <span class="title">Default applies</span>
      <label class="toggle-chip"><input type="radio" name="burr-applies" checked={change.all} onchange={() => (change!.all = true)} />All brews</label>
      <label class="toggle-chip"><input type="radio" name="burr-applies" checked={!change.all} onchange={() => (change!.all = false)} />From</label>
      <!-- Kept in place under All brews, so picking From moves nothing. -->
      <input class="ctl-select" type="date" aria-label="From date" min={latest} max={today} value={change.from} style:visibility={change.all ? 'hidden' : null} oninput={(e) => (change!.from = e.currentTarget.value)} />
    </div>
    {#if change.all && base.history.some((e) => e.from !== null)}<p class="warn">This replaces the burr history on this grinder.</p>{/if}
    {#if change.all && change.burrs !== null && stockListed(base.history)}<p class="warn">Brews on stock burrs will count under {change.burrs}.</p>{/if}
  {/if}

  {#if past.length}
    <div class="history">
      <span class="title">History</span>
      <ul>
        {#each past as p, i (i)}
          <li>
            <span class="period">{periodLine(p)}</span>
            <button type="button" class="button button-secondary" aria-expanded={edit?.i === i} aria-label="{edit?.i === i ? 'Done' : 'Edit'} {periodLine(p)}" onclick={() => toggleEdit(i)}>{edit?.i === i ? 'Done' : 'Edit'}</button>
            {#if edit?.i === i}
              {@const b = bounds(edit.i)}
              <div class="period-edit">
                <span class="until">
                  <label for="gear-burr-until">Until</label>
                  <input id="gear-burr-until" class="ctl-select" type="date" min={b.min} max={b.max} value={edit.until} oninput={(e) => (edit!.until = e.currentTarget.value)} />
                </span>
                <button type="button" class="button button-danger" aria-label="Remove {periodLine(p)}" onclick={() => removePeriod(i)}>Remove</button>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}
  {#if !picking}{@render alert()}{/if}
</div>

<style>
  .burr-sets {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-block: var(--space-1);
  }
  .head, .set-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 3.5rem;
    grid-template-areas: 'name actions radio' 'fields fields fields';
    align-items: center;
    column-gap: var(--space-2);
  }
  .title {
    grid-area: name;
    font-weight: 600;
  }
  .default-head {
    grid-area: radio;
    justify-self: center;
    font-size: 0.8rem;
    color: var(--color-text-muted);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .set-name {
    grid-area: name;
    overflow-wrap: anywhere;
  }
  .ticked {
    text-decoration: underline dotted;
    justify-self: start;
  }
  /* Two fixed columns, so buttons are one size and Removes line up whether or not a row has a first button. */
  .set-actions {
    grid-area: actions;
    display: grid;
    grid-template-columns: repeat(2, 6.5rem);
    gap: var(--space-2);
  }
  .remove {
    grid-column: 2;
  }
  .set-default {
    grid-area: radio;
    justify-self: center;
    display: grid;
    place-items: center;
    min-width: 2.75rem;
    min-height: 2.25rem;
    margin: 0;
    cursor: pointer;
  }
  .set-default input {
    width: 1.15rem;
    height: 1.15rem;
    accent-color: var(--color-accent);
  }
  .new-fields {
    grid-area: fields;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    column-gap: var(--space-3);
    margin-top: var(--space-1);
    padding-left: var(--space-3);
    border-left: 2px solid var(--color-border);
  }
  .form-field {
    min-width: 0;
    margin-bottom: var(--space-2);
  }
  .picker, .open-buttons, .applies, .until {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: center;
  }
  .picker {
    align-items: flex-end;
  }
  .picker .form-field {
    flex: 1 1 10rem;
    margin: 0;
  }
  .pick-actions {
    display: grid;
    grid-template-columns: repeat(2, 5.5rem);
    gap: var(--space-2);
  }
  .open-buttons .button {
    flex: 0 1 12rem;
  }
  .burr-sets .button {
    margin: 0;
    min-height: 2.25rem;
    padding-inline: var(--space-2);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    text-align: center;
  }
  .applies input[type='date'], .until input {
    width: auto;
  }
  .applies .toggle-chip {
    width: 5rem;
  }
  .warn {
    margin: 0;
    font-size: 0.85rem;
    color: var(--chip-text);
  }
  .history li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 6.5rem;
    align-items: center;
    gap: var(--space-2);
  }
  /* The row's own columns, so Remove is Done's size and sits under it. */
  .period-edit {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: subgrid;
    align-items: center;
  }
  /* A narrow block (phones): each row's buttons go under its name. */
  @container (max-width: 25rem) {
    .set-row {
      grid-template-columns: minmax(0, 1fr) 3.5rem;
      grid-template-areas: 'name radio' 'actions actions' 'fields fields';
      row-gap: var(--space-1);
    }
    .head {
      grid-template-columns: minmax(0, 1fr) 3.5rem;
      grid-template-areas: 'name radio';
    }
    .set-actions {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @media (max-width: 640px) {
    .burr-sets .button, .set-default, .title .mode-tip-button {
      min-height: 44px;
    }
    .title .mode-tip-button {
      min-width: 44px;
    }
    .open-buttons .button {
      flex: 1 1 0;
    }
    /* Phones: type | size, then coating across. */
    .new-fields {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .new-fields .form-field:last-child {
      grid-column: 1 / -1;
    }
  }
</style>
