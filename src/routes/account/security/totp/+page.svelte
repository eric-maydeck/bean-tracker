<script lang="ts">
  import { enhance } from '$app/forms';
  import { stay } from '#lib/stay.ts';
  let { data, form } = $props();
</script>

<svelte:head>
  <title>Bean Tracker - Set up two-step sign-in</title>
</svelte:head>

<h1>Set up two-step sign-in</h1>

{#if form?.codes}
  <p>Two-step sign-in is on. Save these now; they won't be shown again. Each works once if you lose your phone.</p>
  <ul class="recovery-codes">
    {#each form.codes as c (c)}<li><code>{c}</code></li>{/each}
  </ul>
  <a class="button" href="/coffees">Continue</a>
{:else}
  <p>Scan this with an authenticator app (or enter the key below), then enter the 6-digit code it shows.</p>
  <img class="totp-qr" src={data.qr} alt="QR code for your authenticator app" width="200" height="200" />
  <p><code data-secret={data.secret}>{data.grouped}</code></p>
  <p><a href={data.uri}>Open in authenticator app</a></p>

  {#if form?.error}
    <p class="badge badge-urgent">{form.error}</p>
  {/if}

  <form method="POST" use:enhance={stay}>
    {#if data.totpOn}
      <div class="form-field">
        <label for="current">Current code (or a recovery code)</label>
        <input id="current" name="current" autocomplete="off" required autofocus />
      </div>
    {/if}
    <div class="form-field">
      <label for="code">{data.totpOn ? 'Code from the new key' : 'Code'}</label>
      <input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" required autofocus={!data.totpOn} />
    </div>
    <button class="button" type="submit">Turn on</button>
  </form>
{/if}

<style>
  form {
    max-width: 20rem;
  }
  .recovery-codes {
    list-style: none;
    padding: 0;
    columns: 2;
    max-width: 20rem;
  }
</style>
