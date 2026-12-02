<script lang="ts">
  import { page } from '$app/state';
  import { enhance } from '$app/forms';
  import { invalidateAll } from '$app/navigation';
  let { data, children } = $props();
  const home = $derived(page.data.home);
  const dismiss = () => async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => { await update({ reset: false }); await invalidateAll(); };
</script>

<!-- Settings are short lists: a readable column, not the page's full width. -->
<div class="acct">
  {#if data.setupIncomplete}
    <form class="notice finish-setup" method="POST" action="{home}/account?/dismissSetup" use:enhance={dismiss}>
      <p class="still-open">Setup isn't finished. Still open: {data.stillOpen.join(', ')}</p>
      <span class="actions">
        <a class="button button-secondary" href="{home}/setup">Finish setting up</a>
        <button class="button button-ghost" type="submit">Dismiss</button>
      </span>
    </form>
  {/if}
  {@render children()}
</div>

<style>
  .acct { max-width: 52rem; }
  .acct :global(.lead) { color: var(--color-text-muted); margin: 0 0 var(--space-5); }
  .acct :global(p.badge) { white-space: normal; max-width: 100%; border-radius: var(--radius); padding: 0.3rem 0.8rem; }
  /* One line: the message left, the buttons right (they wrap under it on a phone). */
  .finish-setup { max-width: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-4); padding-block: var(--space-2); margin-bottom: var(--space-4); }
  .still-open { margin: 0; }
  .actions { display: flex; gap: var(--space-2); }
</style>
