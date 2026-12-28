<script lang="ts">
  import { applyAction, deserialize, enhance } from '$app/forms';
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import PasswordRules from '#lib/components/PasswordRules.svelte';
  import SetupSteps from '#lib/components/SetupSteps.svelte';
  import VisibilityControls from '#lib/components/VisibilityControls.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import BqZipPicker from '#lib/components/BqZipPicker.svelte';
  import CoffeeForm from '#lib/components/CoffeeForm.svelte';
  import { representativeOf } from '#lib/timeZones.ts';
  import { DATE_FORMAT_LABEL, type DateFormat } from '#lib/localDate.ts';
  import { importSummary } from '#lib/importSummary.ts';

  let { data, form } = $props();
  const home = $derived(page.data.home);
  const failure = $derived(form && 'error' in form ? String(form.error) : null);
  const pwError = $derived(form && 'pwError' in form ? String(form.pwError) : '');
  const summary = $derived(form && 'changes' in form && form.changes ? importSummary(form.changes) : null);

  // Form state follows the server's values (kept across the steps' own saves).
  let visibility = $state(data.visibility);
  let sections = $state([...data.sections]);
  // Public with nothing ticked can't be saved: Next is off and later steps are plain text until it is fixed.
  const visibilityValid = $derived(visibility === 'private' || sections.length > 0);
  const DISCORD_RESULT = { linked: 'Discord linked.', taken: 'That Discord account already belongs to another account.', failed: 'Linking Discord failed. Try again.', reauth: 'For your security, sign in again to do this.' } as const;
  let pw = $state('');
  let pw2 = $state('');
  let zone = $state(data.zone);
  let username = $state(form && 'username' in form ? String(form.username) : data.username);
  let displayName = $state(form && 'displayName' in form ? String(form.displayName ?? '') : data.displayName);
  const FORMAT_OPTIONS = (Object.keys(DATE_FORMAT_LABEL) as DateFormat[]).map((k) => [k, DATE_FORMAT_LABEL[k]] as const);
  const CAFFEINE_OPTIONS = [['caffeinated', 'Caffeinated'], ['decaf', 'Decaf'], ['all', 'All']] as const;
  // A fresh account's zone is the UTC default: offer the browser's own.
  onMount(() => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (data.zone === 'UTC') zone = representativeOf(here);
  });

  // CoffeeForm intercepts its own submits (standards check), so its Skip posts on its own.
  async function skipCoffee() {
    const body = new FormData();
    body.set('step', 'coffee');
    try {
      const res = await fetch('?/skip', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
      await applyAction(deserialize(await res.text()));
    } catch {
      location.reload();
    }
  }

  // Where each step's settings live afterwards (the coffee step has no settings page).
  const LATER = { signin: 'security', name: 'profile', privacy: 'privacy', basics: 'time', import: 'bean-conqueror', coffee: '' } as const;
  const HELP = { privacy: '/help/how-account-settings', basics: '/help/how-account-settings', name: '/help/how-account-settings', signin: '/help/how-account-settings', import: '/help/how-import-bq', coffee: '/help/how-add-coffee' } as const;
</script>

<svelte:head><title>Bean Tracker - Set up your account</title></svelte:head>

<h1>Set up your account</h1>
<SetupSteps current={data.n} links={data.links} locked={data.step === 'privacy' && !visibilityValid} />

{#snippet links()}
  <p class="text-muted helper">
    <a href={HELP[data.step]} target="_blank" rel="noopener">How this works</a> · <a href="{home}/account/{LATER[data.step]}" target="_blank" rel="noopener">Change this later in your account</a>{#if data.step === 'coffee'} · <a href="/help#first-steps" target="_blank" rel="noopener">First steps in the guide</a>{/if}
  </p>
{/snippet}
{#snippet errorLine()}{#if failure}<p class="badge badge-urgent" role="alert">{failure}</p>{/if}{/snippet}
{#snippet back()}{#if data.back}<a class="button button-secondary" href={data.back}>Back</a>{/if}{/snippet}
{#snippet skip()}<button class="button button-secondary" type="submit" name="step" value={data.step} formaction="?/skip" formnovalidate>Skip for now</button>{/snippet}

<div class="wizard">
{#if data.step === 'signin'}
  <p>This is how you sign in.</p>
  <div class="chart-panel">
    <h2 class="stat-label">Sign in</h2>
    {#if data.discord}<p class="notice" role="status">{DISCORD_RESULT[data.discord]}</p>{/if}
    {#if data.discordConfigured}
      {#if data.discordLinked}
        <p>Linked to Discord</p>
      {:else}
        <p><a class="button" href="/login/discord?intent=link&return=setup" data-sveltekit-reload>Link Discord</a></p>
      {/if}
    {/if}
    {#if data.hasPassword}
      <p>Password set</p>
    {:else if page.data.viewingAs}
      <p class="viewas-note">Not available while viewing as someone.</p>
    {:else}
      <form method="POST" action="?/password" use:enhance>
        <h3 class="stat-label">Set a password</h3>
        <div class="wizard-form">
          <div class="form-field">
            <label for="password">Password</label>
            <input id="password" name="password" type="password" autocomplete="new-password" minlength="12" required bind:value={pw} />
          </div>
          <div class="form-field">
            <label for="confirm">Password again</label>
            <input id="confirm" name="confirm" type="password" autocomplete="new-password" minlength="12" required bind:value={pw2} />
            {#key form}<PasswordRules {pw} {pw2} {username} error={pwError} />{/key}
          </div>
        </div>
        {@render errorLine()}
        <button class="button" type="submit">Set password</button>
      </form>
    {/if}
  </div>
  <div class="form-actions"><a class="button" href={data.links[2]}>Next</a></div>
{:else if data.step === 'name'}
  <p>Change your username or display name. Your page is /users/{username.trim().toLowerCase() || 'name'}.</p>
  <form method="POST" action="?/name" use:enhance>
   <div class="chart-panel">
    <h2 class="stat-label">Your name</h2>
    <div class="wizard-form">
    <div class="form-field">
      <label for="username">Username</label>
      <input id="username" name="username" autocomplete="username" bind:value={username} required />
    </div>
    <div class="form-field">
      <label for="displayName">Display name (optional)</label>
      <input id="displayName" name="displayName" bind:value={displayName} />
    </div>
    </div>
   </div>
    {@render errorLine()}
    <div class="form-actions">{@render back()}<button class="button" type="submit">Next</button></div>
  </form>
{:else if data.step === 'privacy'}
  <p>Choose who can see your site. You can change this any time.</p>
  <form method="POST" action="?/privacy" use:enhance>
    <VisibilityControls bind:visibility bind:sections />
    <p class="text-muted">Your account starts Private: only you can see it.</p>
    {@render errorLine()}
    <div class="form-actions">{@render back()}<button class="button" type="submit" disabled={!visibilityValid}>{data.last ? 'Finish' : 'Next'}</button>{@render skip()}</div>
  </form>
{:else if data.step === 'basics'}
  <p>Set the basics so your stats line up with your day.</p>
  <form method="POST" action="?/basics" use:enhance>
    <div class="chart-panel">
      <h2 class="stat-label">Time</h2>
      <div class="row">
        <div><label for="zone">Brewing timezone</label><br /><small class="text-muted">Where day and hour lines are drawn in your stats</small></div>
        <select class="ctl-select" id="zone" name="zone" bind:value={zone}>{#each data.zones as z (z.value)}<option value={z.value}>{z.label}</option>{/each}</select>
      </div>
      <div class="row">
        <div><label for="dateFormat">Date format</label><br /><small class="text-muted">How dates and times are written</small></div>
        <select class="ctl-select" id="dateFormat" name="dateFormat" value={data.dateFormat}>{#each FORMAT_OPTIONS as [k, l] (k)}<option value={k}>{l}</option>{/each}</select>
      </div>
    </div>
    <div class="chart-panel">
      <h2 class="stat-label">Household and Stats</h2>
      <div class="row">
        <div><label for="householdSize">Household size</label><br /><small class="text-muted">Per-person stats divide your totals by this number</small></div>
        <input class="ctl-select" id="householdSize" name="householdSize" type="number" step="1" inputmode="numeric" value={data.householdSize} required />
      </div>
      <div class="row">
        <div><label for="defaultCaffeine">Default caffeine filter</label><br /><small class="text-muted">What the Stats Caffeine filter shows when it is on Default</small></div>
        <select class="ctl-select" id="defaultCaffeine" name="defaultCaffeine" value={data.defaultCaffeine}>{#each CAFFEINE_OPTIONS as [k, l] (k)}<option value={k}>{l}</option>{/each}</select>
      </div>
    </div>
    {@render errorLine()}
    <div class="form-actions">{@render back()}<button class="button" type="submit">{data.last ? 'Finish' : 'Next'}</button>{@render skip()}</div>
  </form>
{:else if data.step === 'import'}
  <p>Bring in your brews and beans from Bean Conqueror, or skip and add them later.</p>
  <div class="chart-panel">
    <h2 class="stat-label">Import from BQ</h2>
    <p class="text-muted">In Bean Conqueror: Settings → Export, then pick Beanconqueror.zip here.</p>
    <BqZipPicker action="?/import" review={data.reviewFirst} />
    {@render errorLine()}
    {#if summary}
      <div role="status">
        {#if summary.headline}<p>{summary.headline}</p>{/if}
        {#if summary.lines.length}<ul>{#each summary.lines as line (line)}<li>{line}</li>{/each}</ul>{/if}
        {#if form && 'changes' in form && form.changes && form.changes.untracked.total > 0}
          <p><a href="{home}/account/bean-conqueror#bean-matching">Track them on your account page</a></p>
        {/if}
      </div>
    {/if}
  </div>
  <div class="form-actions">
    {@render back()}
    {#if form && 'next' in form}
      <a class="button" href={String(form.next)}>{data.last ? 'Finish' : 'Next'}</a>
    {:else}
      <form method="POST" action="?/skip" use:enhance>{@render skip()}</form>
    {/if}
  </div>
{:else}
  <div class="chart-panel">
    <h2 class="stat-label">Add a coffee</h2>
    <p>Add the coffee you are drinking now. Everything else can wait.</p>
    <details class="add" open={!!failure}>
      <summary><Icon name="caret-right" /> Fill in a coffee</summary>
      <CoffeeForm {...data.coffeeForm} formError={failure} submitLabel={data.last ? 'Finish' : 'Next'} />
    </details>
  </div>
  <div class="form-actions">
    {@render back()}
    <button class="button button-secondary" type="button" onclick={skipCoffee}>Skip for now</button>
  </div>
  {#if data.passwordOnly}<p class="text-muted"><a href="{home}/account/security">Link Discord to sign in with one tap</a></p>{/if}
{/if}
{@render links()}
</div>

<style>
  .row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-4); }
  .row + .row { margin-top: var(--space-3); }
  input[type='number'] { width: 6rem; }
  .row select { max-width: 100%; }
  .form-actions :global(.button) { margin: 0; min-height: 44px; display: inline-flex; align-items: center; }
  .helper { margin-top: var(--space-4); }
  .add summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; gap: var(--space-2); list-style: none; }
  .add summary::-webkit-details-marker { display: none; }
  .add :global(button[type=submit]) { min-height: 44px; }
  .add summary :global(svg) { width: 1.25rem; height: 1.25rem; transition: transform 0.15s; }
  .add[open] summary :global(svg) { transform: rotate(90deg); }
</style>
