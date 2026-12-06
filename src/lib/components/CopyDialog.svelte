<script lang="ts">
  // "Copy to my account" (#231): the button, its one confirm dialog and the Open popup. One component for a coffee, a recipe and
  // Pick for me rules. The button sends the copy; a 409 opens the dialog (coffee: already have it; recipe: name taken; pick:
  // profile exists), and Pick always asks for the profile name first. The result is the AddedToast popup (Open, Close).
  import { page } from '$app/state';
  import { coffeeConflictText, copyToAccount, type CopyConflict } from '#lib/copyToAccount.ts';
  import { formatDate } from '#lib/formatDate.ts';
  import AddedToast from './AddedToast.svelte';
  import { showToast } from '#lib/toast.svelte.ts';

  let { body, label, done, name, class: cls = 'button button-secondary' }: {
    body: () => Record<string, unknown> & { kind: 'coffee' | 'recipe' | 'pick' };
    label: string;
    done: string; // the popup text
    name?: () => string; // Pick: the profile name to prefill (the dialog always opens first)
    class?: string;
  } = $props();

  let dlg = $state<HTMLDialogElement>();
  let open = $state(false);
  let conflict = $state<CopyConflict | null>(null);
  let value = $state('');
  let busy = $state(false);
  let error = $state('');
  let added = $state<string | null>(null); // the copy's href while its popup shows
  const home = $derived<string>(page.data.accountHome);

  const close = () => { open = false; conflict = null; error = ''; };
  $effect(() => {
    if (open && dlg && !dlg.open) {
      dlg.showModal();
      dlg.querySelector<HTMLElement>('h2')?.focus(); // not the name field: a phone keyboard must not pop up on open
    }
  });

  async function send(extra: Record<string, unknown> = {}) {
    busy = true;
    error = '';
    const r = await copyToAccount(home, { ...body(), ...extra });
    busy = false;
    if ('href' in r) {
      close();
      added = r.href;
    } else if ('conflict' in r) {
      conflict = r.conflict;
      if (r.conflict.kind === 'recipe') value = r.conflict.suggested;
      open = true;
    } else if (open) error = r.error;
    else showToast(r.error); // no dialog to show it in: a dialog here would offer Save for a copy that can't happen
  }

  function click() {
    if (name) { value = name(); open = true; } else send();
  }
  function confirm() {
    const k = body().kind;
    if (k === 'coffee') send({ force: true });
    else if (k === 'recipe') send({ name: value });
    else send(conflict?.kind === 'pick' ? { name: conflict.name, replace: true } : { name: value });
  }

  const coffeeText = (c: Extract<CopyConflict, { kind: 'coffee' }>) => coffeeConflictText(c, formatDate);
  // Pick: the name field shows until the name clashes; then the question replaces it.
  const askName = $derived(!!name && !conflict || conflict?.kind === 'recipe');
  const confirmLabel = $derived(conflict?.kind === 'coffee' ? 'Copy anyway' : conflict?.kind === 'pick' ? 'Replace' : 'Copy');
  let pressedBackdrop = false;
</script>

<button class={cls} type="button" onclick={click} disabled={busy && !open}>{label}</button>

<!-- moved to <body>: the popup's buttons must not join the button row this component sits in -->
<div {@attach (el) => { document.body.append(el); }}><AddedToast bind:slug={added} message={done} href={added ?? undefined} /></div>

{#if open}
  <dialog class="copy-dialog" aria-labelledby="copy-title" bind:this={dlg} onclose={close} onpointerdown={(e) => (pressedBackdrop = e.target === dlg)} onclick={(e) => e.target === dlg && pressedBackdrop && dlg?.close()}>
    <h2 id="copy-title" tabindex="-1">
      {#if conflict?.kind === 'coffee'}You already have this coffee: {coffeeText(conflict)}
      {:else if conflict?.kind === 'recipe'}You already have a recipe named {conflict.name}.
      {:else if conflict?.kind === 'pick'}Replace your profile {conflict.name}?
      {:else}{label}{/if}
    </h2>
    {#if askName}
      <div class="form-field">
        <label for="copy-name">{conflict?.kind === 'recipe' ? 'Copy it as' : 'Profile name'}</label>
        <input id="copy-name" type="text" maxlength="40" bind:value onkeydown={(e) => e.key === 'Enter' && value.trim() && confirm()} />
      </div>
    {/if}
    {#if error}<p class="badge badge-urgent" role="alert">{error}</p>{/if}
    <div class="dlg-buttons" data-button-row>
      <button type="button" class="button" disabled={busy || (askName && !value.trim())} onclick={confirm}>{conflict ? confirmLabel : 'Copy'}</button>
      <button type="button" class="button button-ghost" onclick={() => dlg?.close()}>Cancel</button>
    </div>
  </dialog>
{/if}

<style>
  .copy-dialog { width: min(28rem, 100% - 2rem); border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface); color: inherit; padding: var(--space-4); }
  .copy-dialog::backdrop { background: rgb(0 0 0 / 0.45); }
  .copy-dialog h2:focus { outline: none; }
  .copy-dialog h2 { padding: 0; border: 0; margin: 0 0 var(--space-3); font-size: 1.1rem; overflow-wrap: anywhere; }
  .dlg-buttons { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .dlg-buttons .button { flex: 1 1 0; margin: 0; min-height: 44px; }
  .copy-dialog .form-field { margin-bottom: var(--space-3); }
  .copy-dialog input { min-height: 44px; }
</style>
