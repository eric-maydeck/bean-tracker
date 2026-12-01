<script lang="ts">
  import { page } from '$app/state';
  import { enhance } from '$app/forms';
  import Stamp from '#lib/components/Stamp.svelte';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  const home = $derived(page.data.home);

  type Device = { id: number; device: string; method: string; ip: string | null; location: string | null; lastSeenAt: string; current: boolean };
  type Security = {
    username: string; role: string; hasPassword: boolean; discordLinked: boolean; discordConfigured: boolean;
    discord: 'linked' | 'taken' | 'failed' | 'reauth' | null; totpOn: boolean; canTurnOffTotp: boolean; devices: Device[];
  };
  let { security: s, form }: { security: Security; form: { sec?: string; secDone?: string } | null } = $props();
  const LINK_MESSAGE = {
    linked: 'Discord linked.', taken: 'That Discord account already belongs to another account.', failed: 'Linking Discord failed. Try again.', reauth: 'For your security, sign in again to do this.'
  };
  let editing = $state(false);
  // The site's destructive-action confirm is the native dialog (as for Delete on coffees).
  const ask = (message: string) => ({ cancel }: { cancel: () => void }) => { if (!confirm(message)) cancel(); };
</script>

<section data-row-scope class="chart-panel" data-section="security">
  <HeadingAnchor id="sign-in-security">Sign-in and security</HeadingAnchor>
  <p>Signed in as <strong>@{s.username}</strong> <span class="text-muted">({s.role})</span></p>
  {#if form?.sec}<p class="badge badge-urgent" role="alert">{form.sec}</p>{:else if form?.secDone}<p class="badge" role="status">{form.secDone}</p>{/if}
  {#if s.discord}<p class="badge" class:badge-urgent={s.discord !== 'linked'} role={s.discord === 'linked' ? 'status' : 'alert'}>{LINK_MESSAGE[s.discord]}</p>{/if}

  <HeadingAnchor id="password" level={3}>Password</HeadingAnchor>
  {#if !s.hasPassword || editing}
    <form method="POST" action="?/setPassword" use:enhance={() => async ({ result, update }) => { await update(); if (result.type === 'success') editing = false; }} class="sec-form">
      <input type="text" name="username" value={s.username} autocomplete="username" hidden />
      {#if s.hasPassword}
        <div class="form-field"><label for="sec-current">Current password</label><input id="sec-current" name="current" type="password" autocomplete="current-password" required /></div>
      {/if}
      <div class="form-field"><label for="sec-new">New password (12 characters or more)</label><input id="sec-new" name="password" type="password" autocomplete="new-password" minlength="12" required /></div>
      <div class="form-field"><label for="sec-confirm">New password again</label><input id="sec-confirm" name="confirm" type="password" autocomplete="new-password" minlength="12" required /></div>
      <div class="action-buttons">
        <button class="button" type="submit">{s.hasPassword ? 'Change password' : 'Set password'}</button>
        {#if s.hasPassword}<button class="button button-secondary" type="button" onclick={() => (editing = false)}>Cancel</button>{/if}
      </div>
    </form>
  {:else}
    <p class="text-muted">A password is set.</p>
    <div class="action-buttons">
      <button class="button button-secondary" type="button" onclick={() => (editing = true)}>Change password</button>
      {#if s.discordLinked}
        <form method="POST" action="?/removePassword" use:enhance={ask('Remove your password? You will sign in with Discord only.')}><button class="button button-danger" type="submit">Remove password</button></form>
      {/if}
    </div>
  {/if}

  <HeadingAnchor id="discord" level={3}>Discord</HeadingAnchor>
  {#if s.discordLinked}
    <p class="text-muted">Discord is linked.{#if !s.hasPassword} Set a password to be able to unlink it.{/if}</p>
    {#if s.hasPassword}
      <form method="POST" action="?/unlinkDiscord" use:enhance={ask('Unlink Discord? You will sign in with your password only.')}><button class="button button-danger" type="submit">Unlink Discord</button></form>
    {/if}
  {:else if s.discordConfigured}
    <p class="text-muted">Link Discord to sign in with one click.</p>
    <a class="button button-secondary" href="/login/discord?intent=link&redirectTo=%2Faccount" data-sveltekit-reload>Link Discord</a>
  {:else}
    <p class="text-muted">Discord sign-in is not set up on this server.</p>
  {/if}

  <HeadingAnchor id="authenticator" level={3}>Authenticator app</HeadingAnchor>
  <p class="text-muted">{s.totpOn ? 'Two-step sign-in is on.' : 'Two-step sign-in is off.'}</p>
  <div class="action-buttons">
    <a class="button button-secondary" href="{home}/account/security/totp">{s.totpOn ? 'Replace' : 'Set up'}</a>
  </div>
  {#if s.totpOn && s.canTurnOffTotp}
    <form method="POST" action="?/turnOffTotp" use:enhance class="sec-form">
      <div class="form-field"><label for="sec-code">Code to turn it off</label><input id="sec-code" name="code" autocomplete="one-time-code" required /></div>
      <button class="button button-danger" type="submit">Turn off</button>
    </form>
  {:else if s.totpOn}
    <p class="text-muted">Remove your password to turn this off.</p>
  {/if}

  <HeadingAnchor id="devices" level={3}>Signed-in devices</HeadingAnchor>
  <ul class="sec-devices">
    {#each s.devices as d (d.id)}
      <li>
        <span class="sec-what">
          <strong>{d.device}</strong>{#if d.current} <span class="badge">This device</span>{/if}
          <span class="text-muted">{[d.location, d.ip].filter(Boolean).join(' · ')} · last seen <Stamp iso={d.lastSeenAt} minute /></span>
        </span>
        {#if !d.current}
          <form method="POST" action="?/signOutSession" use:enhance>
            <input type="hidden" name="sessionId" value={d.id} />
            <button class="button button-secondary" type="submit">Sign out</button>
          </form>
        {/if}
      </li>
    {/each}
  </ul>
  <form method="POST" action="?/signOutEverywhere" use:enhance={ask('Sign out of every device, including this one?')}><button class="button button-danger" type="submit">Sign out everywhere</button></form>
</section>

<style>
  .sec-form { max-width: 20rem; }
  .sec-devices { list-style: none; padding: 0; margin: 0 0 var(--space-3); }
  .sec-devices li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--color-border); }
  .sec-devices li:last-child { border-bottom: 0; }
  .sec-devices form { flex-shrink: 0; } /* the device text wraps; the Sign out button never does */
  .action-buttons { margin-top: var(--space-4); }
  .sec-what { display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
  .sec-what .text-muted { font-size: 0.85rem; }
  .sec-devices .button, .action-buttons .button, section > .button, .sec-form .button, section > form .button { min-height: 44px; display: inline-flex; align-items: center; } /* the shared .button has no 44px floor */
  p.badge { white-space: normal; max-width: 100%; }
  .sec-what .badge { align-self: flex-start; }
</style>
