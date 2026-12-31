<script lang="ts">
  // Account > Brewing: rename the roast levels and turn half steps off (#349). Everything is staged until Save.
  import { untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { SvelteSet } from 'svelte/reactivity';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import SettingRow from '#lib/components/SettingRow.svelte';
  import Switch from '#lib/components/Switch.svelte';
  import RoastBeans from '#lib/components/RoastBeans.svelte';
  import { showToast } from '#lib/toast.svelte.ts';
  import { postAction } from '#lib/postAction.ts';
  import { DEFAULT_ROAST_LEVELS, checkedSteps, nameErrors, nameProblem, shownStep, type HalfSteps } from '#lib/roastLevels.ts';

  type Off = Exclude<HalfSteps, 'on'>;
  let { roast }: { roast: { half: HalfSteps; levels: { degrees: number; name: string; coffees: number }[] } } = $props();

  const STATE: Record<Off, string> = { up: 'Half steps round up.', down: 'Half steps round down.', keep: 'Coffees on a half step keep their names.' };
  const DEFAULTS = new Map(DEFAULT_ROAST_LEVELS.map((r) => [r.degrees_of_roast, r.roast_level]));
  const stored = () => Object.fromEntries(roast.levels.map((l) => [l.degrees, l.name])) as Record<number, string>;

  // The staged copy. It follows what is saved, and only that: other cards reload the page data without touching it.
  let half = $state<HalfSteps>(untrack(() => roast.half));
  let draft = $state(untrack(stored));
  const savedKey = $derived(JSON.stringify([roast.half, roast.levels.map((l) => l.name)]));
  $effect(() => {
    savedKey;
    untrack(reset);
  });
  function reset() {
    setHalf(roast.half);
    draft = stored();
    error = null;
  }
  function setHalf(v: HalfSteps) {
    half = v;
    revealed.clear();
  }

  const checked = $derived(new Set(checkedSteps(half)));
  // Half rows shown while half steps are off: when there is something to do with one (a clash, or with names kept, a
  // coffee or a rename). It then stays until saved, so it can't vanish while being typed in.
  const revealed = new SvelteSet<number>();
  // What Save posts: every name that is valid on its own, shown or hidden, so a rename survives being hidden. A shown
  // invalid one blocks Save; a hidden one is left out and keeps its saved name.
  const valid = (step: number) => !nameProblem(draft[step]);
  const errors = $derived(nameErrors(new Map(roast.levels.map((l) =>
    [l.degrees, valid(l.degrees) || checked.has(l.degrees) || revealed.has(l.degrees) ? draft[l.degrees] : l.name]))));
  const sent = $derived(roast.levels.filter((l) => valid(l.degrees)));
  const dirty = $derived(half !== roast.half || roast.levels.some((l) => draft[l.degrees] !== l.name));
  const changed = $derived(half !== roast.half || sent.some((l) => draft[l.degrees].trim() !== l.name));
  const coffeesShownAt = (step: number) => roast.levels.reduce((n, l) => n + (shownStep(l.degrees, half) === step ? l.coffees : 0), 0);
  const onHalf = $derived(roast.levels.reduce((n, l) => n + (Number.isInteger(l.degrees) ? 0 : l.coffees), 0));
  const idle = (l: (typeof roast.levels)[number]) =>
    half !== 'on' && !Number.isInteger(l.degrees) && !errors.has(l.degrees) && (half !== 'keep' || (!l.coffees && draft[l.degrees] === l.name));
  $effect(() => {
    if (half !== 'on') for (const l of roast.levels) if (!Number.isInteger(l.degrees) && !idle(l)) revealed.add(l.degrees);
  });
  const hidden = (l: (typeof roast.levels)[number]) => idle(l) && !revealed.has(l.degrees);
  const eg = (step: number) => `${step} ${draft[step].trim() || DEFAULTS.get(step)}`;

  // The switch. Turning it off with coffees on a half step asks first, and stays on until answered.
  let on = $derived(half === 'on');
  let asking = $state<'off' | 'change' | null>(null);
  let choice = $state<Off | null>(null);
  function toggle(v: boolean) {
    if (v) setHalf('on');
    else if (!onHalf) setHalf('up');
    else {
      on = true;
      choice = null;
      asking = 'off';
    }
  }
  function change() {
    choice = half as Off;
    asking = 'change';
  }

  let dlg = $state<HTMLDialogElement>();
  let pressedBackdrop = false;
  $effect(() => {
    if (dlg && !dlg.open) {
      dlg.showModal();
      dlg.querySelector<HTMLElement>('h2')?.focus();
    }
  });
  function confirm() {
    setHalf(choice!);
    dlg?.close();
  }

  let error = $state<string | null>(null);
  const save: import('$app/forms').SubmitFunction = () => {
    const before = { half: roast.half, ...Object.fromEntries(roast.levels.map((l) => [`name-${l.degrees}`, l.name])) };
    return async ({ result, update }) => {
      if (result.type === 'failure') {
        error = String(result.data?.roastError ?? 'Could not save that');
        return;
      }
      error = null;
      await update({ reset: false, navigate: false });
      if (result.type === 'success') showToast('Roast levels saved.', { undo: () => postAction('?/saveRoastLevels', before) });
    };
  };
</script>

<SettingCard title="Roast levels" id="roast-levels">
  <p class="help">Call each level what you like. Beans match the roast slider in BQ.</p>
  <!-- autocomplete off: Firefox otherwise restores the old switch and names over the page on reload -->
  <form method="POST" action="?/saveRoastLevels" autocomplete="off" use:enhance={save} oninput={() => (error = null)}>
    <input type="hidden" name="half" value={half} />
    <SettingRow label="Half steps" help="Choose between whole beans only when off.">
      <Switch name="half-on" bind:checked={on} label="Half steps" onchange={toggle} />
    </SettingRow>
    {#if half !== 'on'}
      <SettingRow child label={STATE[half]}>
        <button class="button button-secondary rl-button" type="button" onclick={change}>Change</button>
      </SettingRow>
    {/if}
    <div class="rl-row rl-head" aria-hidden="true"><span class="rl-beans">Beans</span><span>Name</span><span class="rl-count">Coffees</span></div>
    <ul>
      {#each roast.levels as l (l.degrees)}
        <!-- a row that isn't shown stays in the form, hidden, so its name is still sent -->
        <li class="rl-row" hidden={hidden(l)}>
          <span class="rl-step">{l.degrees}</span>
          <RoastBeans degrees={l.degrees} />
          <span class="rl-name">
            <input name={valid(l.degrees) ? `name-${l.degrees}` : undefined} type="text" autocomplete="off" bind:value={draft[l.degrees]}
              aria-label="Name for {l.degrees} {l.degrees === 1 ? 'bean' : 'beans'}"
              aria-invalid={errors.has(l.degrees)} aria-describedby={errors.has(l.degrees) ? `rl-error-${l.degrees}` : undefined} />
            {#if errors.has(l.degrees)}<span class="rl-error" id="rl-error-{l.degrees}">{errors.get(l.degrees)}</span>{/if}
          </span>
          <span class="rl-count">{coffeesShownAt(l.degrees)}</span>
        </li>
      {/each}
    </ul>
    <div class="rl-actions" data-form-actions>
      <button class="button button-ghost rl-button" type="button" onclick={() => { draft = Object.fromEntries(DEFAULTS); error = null; }}>Back to defaults</button>
      <button class="button button-secondary rl-button" type="button" disabled={!dirty} onclick={reset}>Cancel</button>
      <button class="button button-solid button-success rl-button" type="submit" disabled={!changed || errors.size > 0}>Save</button>
    </div>
  </form>
  {#if error}<p class="badge badge-urgent err" role="alert">{error}</p>{/if}
</SettingCard>

{#if asking}
  <dialog class="rl-dialog" aria-labelledby="rl-title" bind:this={dlg} onclose={() => (asking = null)}
    onpointerdown={(e) => (pressedBackdrop = e.target === dlg)} onclick={(e) => e.target === dlg && pressedBackdrop && dlg?.close()}>
    <div class="rl-dialog-body">
      <h2 id="rl-title" tabindex="-1">{asking === 'off' ? 'Turn off half steps?' : 'Coffees on a half step'}</h2>
      <p>{onHalf} {onHalf === 1 ? 'coffee is' : 'coffees are'} on a half step.</p>
      <div role="radiogroup" aria-labelledby="rl-title">
        <label><input type="radio" name="rl-choice" value="up" bind:group={choice} /><span><b>Round up</b><span>1.5 shows as {eg(2)}</span></span></label>
        <label><input type="radio" name="rl-choice" value="down" bind:group={choice} /><span><b>Round down</b><span>1.5 shows as {eg(1)}. 0.5 goes up to 1.</span></span></label>
        <label><input type="radio" name="rl-choice" value="keep" bind:group={choice} /><span><b>Keep their half-step names</b></span></label>
      </div>
      <div class="rl-dialog-buttons" data-button-row>
        <button class="button button-ghost" type="button" onclick={() => dlg?.close()}>Cancel</button>
        <button class="button" type="button" disabled={!choice} onclick={confirm}>{asking === 'off' ? 'Turn off' : 'Use this'}</button>
      </div>
    </div>
  </dialog>
{/if}

<style>
  .help { margin: 0; padding: var(--space-1) var(--space-4) var(--space-3); color: var(--color-text-muted); font-size: 0.88rem; }
  ul { list-style: none; margin: 0; padding: 0; }
  /* One set of columns for the header and every row, so names line up. */
  .rl-row { display: grid; grid-template-columns: 1.75rem 4.5rem minmax(0, 20rem) 4rem; align-items: center; gap: var(--space-2); padding: var(--space-1) var(--space-4); }
  .rl-row[hidden] { display: none; }
  .rl-head { border-top: 1px solid var(--color-border); padding-block: var(--space-2) 0; font-size: 0.72rem; text-transform: uppercase; color: var(--color-text-muted); }
  .rl-beans { grid-column: span 2; }
  .rl-step, .rl-count { font-variant-numeric: tabular-nums; }
  .rl-count { justify-self: end; }
  .rl-name { display: flex; flex-direction: column; min-width: 0; }
  input[type='text'] { width: 100%; box-sizing: border-box; padding: var(--space-2); border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface); color: var(--color-text); font: inherit; }
  input[aria-invalid='true'] { border-color: var(--color-urgent); }
  .rl-error { color: var(--color-urgent); font-size: 0.85rem; font-weight: 600; }
  .rl-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--space-2); padding: var(--space-3) var(--space-4); }
  .rl-actions .button, .rl-button { margin: 0; }
  p.err { white-space: normal; border-radius: var(--radius); padding: 0.3rem 0.8rem; margin: 0 var(--space-4) var(--space-3); }

  .rl-dialog { width: min(26rem, 100% - 2rem); padding: 0; border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface); color: inherit; }
  .rl-dialog::backdrop { background: rgb(0 0 0 / 0.45); }
  /* The padding is inside, so a click on the dialog element itself is a click outside. */
  .rl-dialog-body { padding: var(--space-4); }
  .rl-dialog h2 { margin: 0 0 var(--space-2); padding: 0; border: 0; font-size: 1.1rem; }
  .rl-dialog h2:focus { outline: none; }
  .rl-dialog p { margin: 0 0 var(--space-2); }
  .rl-dialog label { display: flex; align-items: center; gap: var(--space-3); min-height: 44px; padding-block: var(--space-1); cursor: pointer; }
  .rl-dialog label input { margin: 0; flex: none; accent-color: var(--color-accent); }
  /* The site sets no color-scheme: without it an unchecked radio is solid white on dark, and reads as picked. */
  :global(:root[data-theme='dark']) .rl-dialog input { color-scheme: dark; }
  @media (prefers-color-scheme: dark) { :global(:root:not([data-theme='light'])) .rl-dialog input { color-scheme: dark; } }
  .rl-dialog label > span { display: flex; flex-direction: column; min-width: 0; }
  .rl-dialog label span span { color: var(--color-text-muted); font-size: 0.88rem; }
  .rl-dialog-buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--space-2); margin-top: var(--space-3); }
  .rl-dialog-buttons .button { flex: 1 1 0; margin: 0; }

  @media (max-width: 640px) {
    .rl-button, .rl-dialog-buttons .button { min-height: 44px; }
    input[type='text'] { min-height: 44px; font-size: 16px; }
    .rl-row { grid-template-columns: 1.75rem 4.5rem minmax(0, 1fr) 3.5rem; }
  }
  /* The narrowest phones: tighter columns, so every default name fits its field and the buttons share a line. */
  @media (max-width: 400px) {
    .rl-row { grid-template-columns: 1.5rem 3.75rem minmax(0, 1fr) 3.5rem; gap: var(--space-1); padding-inline: var(--space-3); }
    .rl-actions { padding-inline: var(--space-3); }
  }
</style>
