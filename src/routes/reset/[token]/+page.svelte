<script lang="ts">
  import { enhance } from '$app/forms';
  import { stay } from '#lib/stay.ts';
  import PasswordRules from '#lib/components/PasswordRules.svelte';
  let { data, form } = $props();
  let pw = $state('');
  let pw2 = $state('');
</script>

<svelte:head>
  <title>Bean Tracker - Reset Password</title>
</svelte:head>

<h1>Reset your password</h1>

{#if !data.live}
  <p class="badge badge-urgent">This link has expired or been used</p>
{:else}
  {#if form?.error}
    <p class="badge badge-urgent">{form.error}</p>
  {/if}
  <form method="POST" use:enhance={stay}>
    <div class="form-field">
      <label for="password">New password</label>
      <input id="password" name="password" type="password" autocomplete="new-password" minlength="12" required bind:value={pw} />
    </div>
    <div class="form-field">
      <label for="password2">New password again</label>
      <input id="password2" name="password2" type="password" autocomplete="new-password" minlength="12" required bind:value={pw2} />
      {#key form}<PasswordRules {pw} {pw2} error={form?.pwError} />{/key}
    </div>
    <button class="button" type="submit">Save password</button>
  </form>
{/if}

<style>
  form {
    max-width: 20rem;
  }
</style>
