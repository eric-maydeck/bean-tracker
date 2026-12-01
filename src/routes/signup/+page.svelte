<script lang="ts">
  import { enhance } from '$app/forms';
  import { stay } from '#lib/stay.ts';
  let { data, form } = $props();
</script>

<svelte:head>
  <title>Bean Tracker - Create Account</title>
</svelte:head>

<h1>Create your account</h1>

{#if data.discordName}
  <p>Signing up with Discord as {data.discordName}.</p>
{/if}
{#if form?.error}
  <p class="badge badge-urgent">{form.error}</p>
{/if}

<form method="POST" use:enhance={stay}>
  {#if data.invite}<input type="hidden" name="invite" value={data.invite} />{/if}
  <div class="form-field">
    <label for="username">Username</label>
    <input id="username" name="username" autocomplete="username" value={form?.username ?? data.username} required />
  </div>
  <div class="form-field">
    <label for="displayName">Display name (optional)</label>
    <input id="displayName" name="displayName" value={form?.displayName ?? ''} />
  </div>
  {#if !data.discordName}
    <div class="form-field">
      <label for="password">Password (12 characters or more)</label>
      <input id="password" name="password" type="password" autocomplete="new-password" minlength="12" required />
    </div>
    <div class="form-field">
      <label for="password2">Password again</label>
      <input id="password2" name="password2" type="password" autocomplete="new-password" minlength="12" required />
    </div>
  {/if}
  <button class="button" type="submit">Create account</button>
</form>

<style>
  form {
    max-width: 20rem;
  }
</style>
