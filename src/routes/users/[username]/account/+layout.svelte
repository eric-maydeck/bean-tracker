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
      <a class="button button-secondary" href="{home}/setup">Finish setting up</a>
      <button class="button button-ghost" type="submit">Dismiss</button>
      <p class="still-open">Still open: {data.stillOpen.join(', ')}</p>
    </form>
  {/if}
  {@render children()}
</div>

<style>
  .acct { max-width: 52rem; }
  .acct :global(.lead) { color: var(--color-text-muted); margin: 0 0 var(--space-5); }
  .acct :global(p.badge) { white-space: normal; max-width: 100%; border-radius: var(--radius); padding: 0.3rem 0.8rem; }
  .finish-setup { max-width: none; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-bottom: var(--space-4); }
  .still-open { flex-basis: 100%; margin: 0; font-weight: 400; color: var(--color-text-muted); }
</style>
