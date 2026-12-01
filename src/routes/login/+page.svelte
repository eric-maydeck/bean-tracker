<script lang="ts">
  import { enhance } from '$app/forms';
  import { stay } from '#lib/stay.ts';
  import { page } from '$app/state';
  let { form, data } = $props();
  let remember = $state(false);
  const discordHref = $derived(`/login/discord?intent=signin${remember ? '&remember=1' : ''}&redirectTo=${encodeURIComponent(page.url.searchParams.get('redirectTo') ?? '')}`);
</script>

<svelte:head>
  <title>Bean Tracker - Sign In</title>
</svelte:head>

<h1>Sign in</h1>

{#if form?.error || data.discordError}
  <p class="badge badge-urgent">{form?.error ?? data.discordError}</p>
{/if}

{#if data.discordEnabled}
  <a class="button discord" href={discordHref} data-sveltekit-reload>Continue with Discord</a>
{/if}

<form method="POST" action="?/login" use:enhance={stay}>
  <input type="hidden" name="redirectTo" value={page.url.searchParams.get('redirectTo') ?? ''} />
  <div class="form-field">
    <label for="username">Username</label>
    <input id="username" name="username" autocomplete="username" required autofocus />
  </div>
  <div class="form-field">
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required />
  </div>
  <div class="form-field form-field-checkbox">
    <label for="remember">
      <input id="remember" name="remember" type="checkbox" bind:checked={remember} />
      Stay signed in
    </label>
  </div>
  <button class="button" type="submit">Sign in</button>
</form>

<style>
  .discord {
    display: flex;
    width: fit-content;
    min-height: 44px;
    align-items: center;
    margin-bottom: var(--space-4);
  }

  /* A password doesn't need the full content width. */
  form {
    max-width: 20rem;
  }
</style>
