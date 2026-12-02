<script lang="ts">
  import { enhance } from '$app/forms';
  import { stay } from '#lib/stay.ts';
  import AlreadySignedUp from '#lib/components/AlreadySignedUp.svelte';
  import PasswordRules from '#lib/components/PasswordRules.svelte';
  import SetupSteps from '#lib/components/SetupSteps.svelte';
  let { data, form } = $props();
  // svelte-ignore state_referenced_locally
  let username = $state(form?.username ?? data.username ?? '');
  // svelte-ignore state_referenced_locally
  let displayName = $state(form?.displayName ?? data.displayName ?? '');
  // Password route: the display name mirrors the username until the person edits it.
  let pw = $state('');
  let pw2 = $state('');
  let edited = $state(!!(form?.displayName ?? data.displayName));

</script>

<svelte:head>
  <title>Bean Tracker - Create Account</title>
</svelte:head>

{#if 'alreadySignedUp' in data}
  <AlreadySignedUp username={String(data.alreadySignedUp)} />
{:else}
<h1>Create your account</h1>
<SetupSteps current={2} links={!data.closed && data.invite ? { 1: `/invite/${data.invite}` } : {}} />

<div class="wizard">
{#if data.closed}
  <p class="notice" role="status">
    {#if data.closed === 'expired'}
      This link has expired or been used. Ask the person who invited you for a new one.
    {:else if data.closed === 'discord'}
      Sign up with Discord from the <a href="/">home page</a>.
    {:else}
      Sign-up is invite-only for now. Ask the person who runs this site for an invite.
    {/if}
  </p>
  <p><a href="/">Back to the home page</a></p>
{:else}
{#if data.discordName}
  <p>Signing up with Discord as {data.discordName}.</p>
{/if}
{#if form?.error}
  <p class="badge badge-urgent">{form.error}</p>
{/if}

<form class="wizard-form" method="POST" use:enhance={stay}>
  {#if data.invite}<input type="hidden" name="invite" value={data.invite} />{/if}
  <div class="form-field">
    <label for="username">Username</label>
    <input id="username" name="username" autocomplete="username" bind:value={username} oninput={() => { if (!edited) displayName = username; }} required />
    <p class="help">Your page: /users/{username.trim().toLowerCase() || 'name'}</p>
  </div>
  <div class="form-field">
    <label for="displayName">Display name (optional)</label>
    <input id="displayName" name="displayName" bind:value={displayName} oninput={() => (edited = true)} />
  </div>
  {#if !data.discordName}
    <div class="form-field">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="new-password" minlength="12" required bind:value={pw} />
    </div>
    <div class="form-field">
      <label for="password2">Password again</label>
      <input id="password2" name="password2" type="password" autocomplete="new-password" minlength="12" required bind:value={pw2} />
      {#key form}<PasswordRules {pw} {pw2} {username} error={form?.pwError} />{/key}
    </div>
  {/if}
  <button class="button" type="submit">Create account</button>
</form>
{/if}
</div>
{/if}

<style>
  .help {
    margin: var(--space-1) 0 0;
    font-size: 0.85rem;
    color: var(--color-text-muted);
    overflow-wrap: anywhere;
  }
</style>
