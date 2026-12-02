<script lang="ts">
  import { page } from '$app/state';
  import { enhance } from '$app/forms';
  import Stamp from '#lib/components/Stamp.svelte';
  import PasswordRules from '#lib/components/PasswordRules.svelte';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import SettingRow from '#lib/components/SettingRow.svelte';
  const home = $derived(page.data.home);

  type Device = { id: number; device: string; method: string; ip: string | null; location: string | null; lastSeenAt: string; current: boolean };
  type Security = {
    username: string; role: string; hasPassword: boolean; discordLinked: boolean; discordConfigured: boolean;
    discord: 'linked' | 'taken' | 'failed' | 'reauth' | null; needsPasswordChange: boolean; totpOn: boolean; canTurnOffTotp: boolean; devices: Device[];
  };
  let { security: s, form }: { security: Security; form: { sec?: string; secDone?: string; pwError?: string } | null } = $props();
  const LINK_MESSAGE = {
    linked: 'Discord linked.', taken: 'That Discord account already belongs to another account.', failed: 'Linking Discord failed. Try again.', reauth: 'For your security, sign in again to do this.'
  };
  let editing = $state(s.needsPasswordChange);
  let pw = $state('');
  let pw2 = $state('');
  // The site's destructive-action confirm is the native dialog (as for Delete on coffees).
  const ask = (message: string) => ({ cancel }: { cancel: () => void }) => { if (!confirm(message)) cancel(); };
</script>

<SettingCard title="Account" id="sign-in-security">
  <SettingRow label="Signed in as" help={s.role}><strong>{s.username}</strong></SettingRow>
</SettingCard>
{#if form?.sec}<p class="badge badge-urgent" role="alert">{form.sec}</p>{:else if form?.secDone}<p class="badge" role="status">{form.secDone}</p>{/if}
{#if s.discord}<p class="badge" class:badge-urgent={s.discord !== 'linked'} role={s.discord === 'linked' ? 'status' : 'alert'}>{LINK_MESSAGE[s.discord]}</p>{/if}

<SettingCard title="Password" id="password">
  {#if !s.hasPassword || editing}
    <form method="POST" action="?/setPassword" use:enhance={() => async ({ result, update }) => { await update(); if (result.type === 'success') { editing = false; pw = ''; pw2 = ''; } }} class="sec-form">
      {#if s.needsPasswordChange}<p class="badge badge-urgent" role="status">Your password doesn't meet the new rules. Choose a new one to continue.</p>{/if}
      <input type="text" name="username" value={s.username} autocomplete="username" hidden />
      {#if s.hasPassword}
        <div class="form-field"><label for="sec-current">Current password</label><input id="sec-current" name="current" type="password" autocomplete="current-password" required /></div>
      {/if}
      <div class="form-field"><label for="sec-new">New password</label><input id="sec-new" name="password" type="password" autocomplete="new-password" minlength="12" required bind:value={pw} /></div>
      <div class="form-field"><label for="sec-confirm">New password again</label><input id="sec-confirm" name="confirm" type="password" autocomplete="new-password" minlength="12" required bind:value={pw2} />{#key form}<PasswordRules {pw} {pw2} username={s.username} error={form?.pwError} />{/key}</div>
      <div class="action-buttons">
        <button class="button" type="submit">{s.hasPassword ? 'Change password' : 'Set password'}</button>
        {#if s.hasPassword && !s.needsPasswordChange}<button class="button button-secondary" type="button" onclick={() => (editing = false)}>Cancel</button>{/if}
      </div>
    </form>
  {:else}
    <SettingRow label="Password" help="A password is set.">
      <button class="button button-secondary" type="button" onclick={() => (editing = true)}>Change password</button>
      {#if s.discordLinked}
        <form method="POST" action="?/removePassword" use:enhance={ask('Remove your password? You will sign in with Discord only.')}><button class="button button-danger" type="submit">Remove password</button></form>
      {/if}
    </SettingRow>
  {/if}
</SettingCard>

<SettingCard title="Discord" id="discord">
  {#if s.discordLinked}
    <SettingRow label="Discord" help={s.hasPassword ? 'Discord is linked.' : 'Discord is linked. Set a password to be able to unlink it.'}>
      {#if s.hasPassword}
        <form method="POST" action="?/unlinkDiscord" use:enhance={ask('Unlink Discord? You will sign in with your password only.')}><button class="button button-danger" type="submit">Unlink Discord</button></form>
      {/if}
    </SettingRow>
  {:else if s.discordConfigured}
    <SettingRow label="Discord" help="Link Discord to sign in with one click.">
      <a class="button button-secondary" href="/login/discord?intent=link" data-sveltekit-reload>Link Discord</a>
    </SettingRow>
  {:else}
    <SettingRow label="Discord" help="Discord sign-in is not set up on this server." />
  {/if}
</SettingCard>

<SettingCard title="Authenticator app" id="authenticator">
  <SettingRow label="Two-step sign-in" help={s.totpOn ? 'Two-step sign-in is on.' : 'Two-step sign-in is off.'}>
    <a class="button button-secondary" href="{home}/account/security/totp">{s.totpOn ? 'Replace' : 'Set up'}</a>
  </SettingRow>
  {#if s.totpOn && s.canTurnOffTotp}
    <form method="POST" action="?/turnOffTotp" use:enhance class="sec-form">
      <div class="form-field"><label for="sec-code">Code to turn it off</label><input id="sec-code" name="code" autocomplete="one-time-code" required /></div>
      <button class="button button-danger" type="submit">Turn off</button>
    </form>
  {:else if s.totpOn}
    <SettingRow label="Turn off" help="Remove your password to turn this off." />
  {/if}
</SettingCard>

<SettingCard title="Signed-in devices" id="devices">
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
  <SettingRow label="Sign out everywhere" help="Ends every session, including this one.">
    <form method="POST" action="?/signOutEverywhere" use:enhance={ask('Sign out of every device, including this one?')}><button class="button button-danger" type="submit">Sign out everywhere</button></form>
  </SettingRow>
</SettingCard>

<style>
  .sec-form { padding: var(--space-3) var(--space-4); max-width: 24rem; }
  .sec-devices { list-style: none; padding: 0 var(--space-4); margin: 0; }
  .sec-devices li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) 0; border-top: 1px solid var(--color-border); }
  .sec-devices li:first-child { border-top: 0; }
  .sec-devices form { flex-shrink: 0; } /* the device text wraps; the Sign out button never does */
  .action-buttons { margin-top: var(--space-4); }
  .sec-what { display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
  .sec-what .text-muted { font-size: 0.85rem; }
  .button { margin: 0; min-height: 44px; display: inline-flex; align-items: center; } /* the shared .button has no 44px floor */
  .sec-what .badge { align-self: flex-start; }
</style>
