<script lang="ts">
  import { enhance } from '$app/forms';
  import { stay } from '#lib/stay.ts';
  let { form } = $props();
</script>

<svelte:head>
  <title>Bean Tracker - Two-step sign-in</title>
</svelte:head>

<h1>Two-step sign-in</h1>
<p>Enter the 6-digit code from your authenticator app.</p>

{#if form?.error}
  <p class="badge badge-urgent">{form.error}</p>
{/if}

<form method="POST" use:enhance={stay}>
  <div class="form-field">
    <label for="code">Code</label>
    <input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" required autofocus />
    <p class="hint">Use a recovery code instead? Type it in the same field.</p>
  </div>
  <div class="form-field form-field-checkbox">
    <label for="trust">
      <input id="trust" name="trust" type="checkbox" />
      Trust this device for 30 days
    </label>
  </div>
  <button class="button" type="submit">Verify</button>
</form>

<style>
  form {
    max-width: 20rem;
  }
</style>
