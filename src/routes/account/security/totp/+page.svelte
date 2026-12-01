<script lang="ts">
  import { enhance } from '$app/forms';
  import { goto } from '$app/navigation';
  import { stay } from '#lib/stay.ts';
  let { data, form } = $props();
  // Before leaving, ask for one recovery code so nobody walks off without saving them (they can't be shown again).
  // Checked here against the codes on screen, so it doesn't spend one.
  let confirming = $state(false);
  let typed = $state('');
  let wrong = $state(false);
  const norm = (c: string) => c.toLowerCase().replace(/[^a-z0-9]/g, '');
  function confirmSaved(e: SubmitEvent) {
    e.preventDefault();
    if (form?.codes?.some((c: string) => norm(c) === norm(typed))) goto('/coffees');
    else wrong = true;
  }
</script>

<svelte:head>
  <title>Bean Tracker - Set up two-step sign-in</title>
</svelte:head>

<h1>Set up two-step sign-in</h1>

{#if form?.codes && confirming}
  <p>To check you saved them, enter one of your recovery codes.</p>
  {#if wrong}
    <p class="badge badge-urgent" role="alert">That isn't one of your codes.</p>
  {/if}
  <form onsubmit={confirmSaved}>
    <div class="form-field">
      <label for="confirm-code">Recovery code</label>
      <input id="confirm-code" bind:value={typed} autocomplete="off" required />
    </div>
    <div class="action-buttons">
      <button class="button button-secondary" type="button" onclick={() => { confirming = false; wrong = false; typed = ''; }}>Show codes again</button>
      <button class="button" type="submit">Continue</button>
    </div>
  </form>
{:else if form?.codes}
  <p>Two-step sign-in is on. Save these now; they won't be shown again. Each works once if you lose your phone.</p>
  <ul class="recovery-codes">
    {#each form.codes as c (c)}<li><code>{c}</code></li>{/each}
  </ul>
  <div class="action-buttons">
    <a
      class="button button-secondary"
      download="bean-tracker-recovery-codes.txt"
      href={'data:text/plain;charset=utf-8,' + encodeURIComponent(`Bean Tracker recovery codes. Each works once.\n\n${form.codes.join('\n')}\n`)}
    >Download codes</a>
    <button class="button" type="button" onclick={() => (confirming = true)}>Continue</button>
  </div>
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
