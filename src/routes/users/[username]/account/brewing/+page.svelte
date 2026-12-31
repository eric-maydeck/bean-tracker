<script lang="ts">
  import { enhance } from '$app/forms';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import SettingRow from '#lib/components/SettingRow.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import { showToast } from '#lib/toast.svelte.ts';
  import { postAction } from '#lib/postAction.ts';
  import { refreshTracked } from '#lib/urlState.ts';
  import { loadChoice, serializeChoice } from '#lib/rememberedChoice.ts';
  import { page } from '$app/state';
  import { at, R } from '#lib/paths.ts';
  import SettingSelect from '../SettingSelect.svelte';
  import RoastLevels from './RoastLevels.svelte';
  let { data, form } = $props();
  const CAFFEINE_OPTIONS = [['caffeinated', 'Caffeinated'], ['decaf', 'Decaf'], ['all', 'All']] as const;
  const fmt = (r: number) => String(Math.round(r * 10) / 10); // 16.67 -> 16.7

  // A short toast when a dose/ratio add or remove saved, with Undo (the opposite action on the same value).
  const toasting = (say: (v: string) => string, reverse: string): import('$app/forms').SubmitFunction => ({ formData }) => {
    const v = String(formData.get('value') ?? '').trim();
    return async ({ result, update }) => {
      await update({ navigate: false });
      if (result.type !== 'success') return;
      showToast(say(v), {
        undo: () => postAction(`?/${reverse}`, { value: v })
      });
    };
  };

  // ✕ confirms in a dialog; "Don't ask again" is remembered per browser.
  const SKIP_KEY = 'account-skip-remove-confirm';
  let pending = $state<{ form: HTMLFormElement; label: string } | null>(null);
  let dontAsk = $state(false);
  function ask(e: MouseEvent, label: string) {
    let skip = false;
    try { skip = loadChoice(localStorage.getItem(SKIP_KEY), ['skip'], Date.now(), Infinity) === 'skip'; } catch { /* storage blocked: ask */ }
    if (skip) return;
    e.preventDefault();
    pending = { form: (e.currentTarget as HTMLButtonElement).form!, label };
  }
  function confirmRemove() {
    const f = pending!.form;
    if (dontAsk) try { localStorage.setItem(SKIP_KEY, serializeChoice('skip', Date.now())); } catch { /* ignore */ }
    pending = null;
    f.requestSubmit();
  }

  // Household size: a failure shows here; a save toasts with Undo.
  let householdError = $state<string | null>(null);
  const saveHousehold: import('$app/forms').SubmitFunction = ({ formData }) => {
    const before = data.householdSize;
    const n = String(formData.get('householdSize') ?? '').trim();
    return async ({ result, update }) => {
      if (result.type === 'failure') {
        householdError = String(result.data?.error ?? 'Could not save that');
        return;
      }
      householdError = null;
      await update({ navigate: false });
      if (result.type !== 'success') return;
      showToast(`Household size set to ${n}.`, {
        undo: async () => {
          const body = new FormData();
          body.set('householdSize', String(before));
          const res = await fetch('?/updateHouseholdSize', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
          const out = (await res.json().catch(() => null)) as { type?: string } | null;
          if (out?.type !== 'success') throw new Error('Could not undo that.');
          await refreshTracked();
        }
      });
    };
  };
</script>

<svelte:head>
  <title>Bean Tracker - Brewing</title>
</svelte:head>

<h1>Brewing</h1>
<p class="lead">The choices Brew now offers, how stats count them, and what you call each roast level.</p>

<SettingCard title="Doses (g)" id="doses">
  <ul class="bn-list">
    {#each data.doses as d (d)}
      <li>
        <form method="POST" action="?/removeDose" use:enhance={toasting((v) => `Removed ${v}g.`, 'addDose')}>
          <input type="hidden" name="value" value={d} />
          <strong class="bn-dose">{d}g</strong>
          <span class="bn-cells">
            {#each data.ratios.ratios as r (r)}
              <span class="bn-cell"><span class="text-muted">1:{fmt(r)}</span><span>{Math.round(d * r)}g</span></span>
            {/each}
          </span>
          <button class="button button-ghost button-icon" type="submit" aria-label="Remove {d}g" onclick={(e) => ask(e, `${d}g`)}><Icon name="x" /></button>
        </form>
      </li>
    {/each}
  </ul>
  <form class="bn-add" method="POST" action="?/addDose" use:enhance={toasting((v) => `Added ${v}g.`, 'removeDose')}>
    <input name="value" type="text" inputmode="decimal" aria-label="New dose in grams" placeholder="18" /><span>g</span>
    <button class="button button-secondary" type="submit">Add</button>
  </form>
  {#if form && 'listError' in form && form.list === 'doses'}<p class="badge badge-urgent err" role="alert">{form.listError}</p>{/if}
</SettingCard>

<SettingCard title="Ratios" id="ratios">
  <ul class="bn-list">
    {#each data.ratios.ratios as r (r)}
      <li>
        <form method="POST" action="?/removeRatio" use:enhance={toasting((v) => `Removed 1:${fmt(Number(v))}.`, 'addRatio')}>
          <input type="hidden" name="value" value={r} />
          <strong class="bn-dose">1:{fmt(r)}</strong>
          <button class="button button-ghost button-icon" type="submit" aria-label="Remove 1:{fmt(r)}" onclick={(e) => ask(e, `1:${fmt(r)}`)}><Icon name="x" /></button>
        </form>
      </li>
    {/each}
  </ul>
  <form class="bn-add" method="POST" action="?/addRatio" use:enhance={toasting((v) => `Added 1:${fmt(Number(v))}.`, 'removeRatio')}>
    <span aria-hidden="true">1:</span>
    <input name="value" type="text" inputmode="decimal" aria-label="New ratio, water per 1 of coffee" placeholder="16" />
    <button class="button button-secondary" type="submit">Add</button>
  </form>
  {#if form && 'listError' in form && form.list === 'ratios'}<p class="badge badge-urgent err" role="alert">{form.listError}</p>{/if}
  {#if data.ratios.derived}<p class="text-muted note">From your brews: your most common ratios over the last year. Editing the list makes it yours.</p>{/if}
</SettingCard>
<p class="text-muted">Up to 6 doses and 6 ratios, offered on each coffee's Brew now page. You have <a href={at(page.data.home, R.recipes)}>{data.recipeCount} {data.recipeCount === 1 ? 'recipe' : 'recipes'}</a>.</p>

<!-- keyed: the staged names must not follow to another account -->
{#key page.params.username}<RoastLevels roast={data.roast} />{/key}

<SettingCard title="Stats" id="household">
  <form method="POST" action="?/updateHouseholdSize" use:enhance={saveHousehold}>
    <SettingRow label="Household size" help="Per-person stats divide your totals by this: an even split, since Bean Conqueror doesn't record who brewed." for="household-size">
      <input id="household-size" name="householdSize" type="number" min="1" max="20" step="1" inputmode="numeric" value={data.householdSize} required />
      <button class="button button-solid button-success" type="submit">Save</button>
    </SettingRow>
  </form>
  {#if householdError}<p class="badge badge-urgent err" role="alert">{householdError}</p>{/if}
  <SettingSelect name="defaultCaffeine" label="Default caffeine filter" help="What the Stats Caffeine filter shows when it is on Default" value={data.defaultCaffeine} options={CAFFEINE_OPTIONS} />
</SettingCard>

{#if pending}
  <div class="modal-backdrop">
    <div class="modal bn-confirm" role="dialog" aria-modal="true" aria-labelledby="bn-confirm-title">
      <h2 id="bn-confirm-title">Remove {pending.label}?</h2>
      <div class="form-field form-field-checkbox">
        <label><input type="checkbox" bind:checked={dontAsk} /> Don't ask again</label>
      </div>
      <div class="action-buttons">
        <button class="button button-danger" type="button" onclick={confirmRemove}>Remove</button>
        <button class="button button-secondary" type="button" onclick={() => (pending = null)}>Cancel</button>
      </div>
    </div>
  </div>
{/if}

<style>
  p.err { margin: 0 var(--space-4) var(--space-3); }
  .note { margin: 0; padding: 0 var(--space-4) var(--space-3); }
  .bn-cells { display: flex; flex-wrap: wrap; flex: 0 1 auto; gap: var(--space-1) var(--space-4); padding: var(--space-2) 0; min-width: 0; }
  .bn-cell { display: flex; flex-direction: column; min-width: 3.75rem; line-height: 1.3; }
  .bn-cell .text-muted { font-size: 0.8rem; }
  .bn-confirm { max-width: 24rem; }
  .bn-list, .bn-add { padding-inline: var(--space-4); }
  .bn-add { padding-bottom: var(--space-3); }
</style>
