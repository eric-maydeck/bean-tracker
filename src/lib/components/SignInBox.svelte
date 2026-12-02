<script lang="ts">
  import { enhance } from '$app/forms';
  import { stay } from '#lib/stay.ts';

  let { discordEnabled, signupMode, error, redirectTo, passwordOpen, heading = true }: {
    discordEnabled: boolean;
    signupMode: 'invite' | 'discord_server' | 'open';
    error: string | null;
    redirectTo: string;
    passwordOpen: boolean;
    heading?: boolean; // false where the page already has a "Sign in" h1
  } = $props();
  let remember = $state(false);
  const discordHref = $derived(`/login/discord?intent=signin${remember ? '&remember=1' : ''}&redirectTo=${encodeURIComponent(redirectTo)}`);
</script>

<div class="card sign-in">
  {#if heading}<h2>Sign in</h2>{/if}
  {#if error}
    <p class="badge badge-urgent">{error}</p>
  {/if}

  {#if discordEnabled}
    <a class="button discord" href={discordHref} data-sveltekit-reload>Continue with Discord</a>
  {/if}
  {#snippet stayBox()}
    <label class="remember">
      <input name="remember" type="checkbox" form="sign-in-form" bind:checked={remember} />
      Stay signed in
    </label>
  {/snippet}
  {#if discordEnabled}{@render stayBox()}{/if}

  {#snippet passwordForm()}
    <form id="sign-in-form" method="POST" action="/login?/login" use:enhance={stay}>
      <input type="hidden" name="redirectTo" value={redirectTo} />
      <div class="form-field">
        <label for="username">Username</label>
        <input id="username" name="username" autocomplete="username" required />
      </div>
      <div class="form-field">
        <label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required />
      </div>
      {#if !discordEnabled}{@render stayBox()}{/if}
      <button class="button" type="submit">Sign in</button>
    </form>
  {/snippet}

  {#if discordEnabled}
    <details open={passwordOpen}>
      <summary>Use a username and password</summary>
      {@render passwordForm()}
    </details>
  {:else}
    {@render passwordForm()}
  {/if}

  <p class="signup">
    New here?
    {#if signupMode === 'invite'}
      Sign-up is invite-only for now.
    {:else if discordEnabled}
      <a href={discordHref} data-sveltekit-reload>Sign up with Discord</a>
    {:else}
      Sign-up is invite-only for now.
    {/if}
  </p>
</div>

<style>
  .sign-in {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  h2 {
    margin: 0;
  }
  .discord {
    display: flex;
    width: fit-content;
    min-height: 44px;
    align-items: center;
  }
  .remember {
    display: flex;
    gap: var(--space-2);
    align-items: center;
  }
  summary {
    cursor: pointer;
    min-height: 44px;
    display: flex;
    align-items: center;
  }
  form {
    max-width: 20rem;
    margin-top: var(--space-2);
  }
  .signup {
    margin: 0;
    color: var(--color-text-muted);
  }
</style>
