<script lang="ts">
  import type { Snippet } from 'svelte';
  import { page } from '$app/state';
  import { browser } from '$app/env';
  import { currentParams } from '#lib/pageUrlState.ts';
  import { writeUrlParams } from '#lib/urlState.ts';
  import { leaveParam, type LeaveLink } from '#lib/leaveUrl.ts';

  // A coffee page jump link (#242). Trusted links (owner's account, or a host the owner lists) go straight out through /go;
  // any other opens "You're leaving" first. `?leave=<which>` opens it (the /go route sends direct visits there); closing drops it.
  let { go, which, leave, children }: { go: string; which: LeaveLink; leave: { href: string; host: string } | null; children: Snippet } = $props();

  let dlg = $state<HTMLDialogElement>();
  let link: HTMLAnchorElement;

  function setParam(on: boolean) {
    const p = new URLSearchParams(currentParams(page.url));
    if (on) p.set('leave', which);
    else p.delete('leave');
    writeUrlParams(p, false);
  }
  function open(e: MouseEvent) {
    if (!leave || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return; // new tab: /go sends it to the dialog
    e.preventDefault();
    if (!dlg!.open) dlg!.showModal();
    setParam(true);
  }
  function closed() {
    if (leaveParam(currentParams(page.url)) === which) setParam(false);
    link.focus();
  }
  // Follows real navigations (first load from /go, Back/Forward); our own shallow goto doesn't re-run it.
  $effect(() => {
    if (!dlg) return;
    const want = leaveParam(currentParams(page.url)) === which;
    if (want && !dlg.open) dlg.showModal();
    else if (!want && dlg.open) dlg.close();
  });
  let pressedBackdrop = false;
</script>

<a href={go} target="_blank" rel="noopener noreferrer" bind:this={link} onclick={open}>{@render children()}</a>
{#if leave && browser}
  <!-- Client-only: the links sit in a <p>, and a server-rendered <dialog> would close it early (hydration mismatch). -->
  <dialog class="leave-dialog" aria-labelledby="leave-title-{which}" bind:this={dlg} onclose={closed} onpointerdown={(e) => (pressedBackdrop = e.target === dlg)} onclick={(e) => e.target === dlg && pressedBackdrop && dlg!.close()}>
    <h2 id="leave-title-{which}">You're leaving Bean Tracker</h2>
    <p>This link goes to <strong>{leave.host}</strong>, a site Bean Tracker doesn't check.</p>
    <p class="leave-url">{leave.href}</p>
    <div class="leave-actions">
      <button type="button" class="button button-ghost" onclick={() => dlg!.close()}>Cancel</button>
      <a class="button" href={leave.href} target="_blank" rel="noopener noreferrer nofollow" onclick={() => dlg!.close()}>Continue</a>
    </div>
  </dialog>
{/if}

<style>
  .leave-dialog {
    width: min(28rem, 100% - 2rem);
    padding: var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    background: var(--color-surface);
    color: var(--color-text);
    font-size: 0.875rem;
  }
  .leave-dialog::backdrop {
    background: rgb(0 0 0 / 0.45);
  }
  h2 {
    margin: 0 0 var(--space-2);
    font-size: 1rem;
  }
  p {
    margin: var(--space-2) 0;
  }
  .leave-url {
    overflow-wrap: anywhere;
    color: var(--color-text-muted);
  }
  .leave-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: var(--space-4);
  }
  .leave-actions .button {
    margin: 0;
  }
  @media (max-width: 640px) {
    .leave-actions .button {
      min-height: 44px;
      display: inline-flex;
      align-items: center;
    }
  }
</style>
