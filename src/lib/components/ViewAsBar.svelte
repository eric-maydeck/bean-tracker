<script lang="ts">
  // Two uses, one spot: an admin viewing as someone (Stop), or a signed-in visitor on someone else's pages (`mine` = the way back, #272).
  let { name, username, mine }: { name: string; username?: string; mine?: string } = $props();
</script>

<!-- Sticky at the top, in the flow: it never covers the page title. The layout sets --viewas-h so the sidebar and the recap reel start below it. -->
<div class="viewas-bar" class:visiting={mine} role="region" aria-label={mine ? "Someone else's pages" : 'Viewing as someone'}>
  {#if mine}
    <span class="who">You're on <strong>{name}</strong>'s pages</span>
    <a class="button button-secondary" href={mine}>Back to mine</a>
  {:else}
    <span class="who">Viewing as <strong>{name}</strong>{#if name !== username}{' '}({username}){/if}</span>
    <form method="POST" action="/view-as/stop">
      <button class="button button-secondary" type="submit">Stop</button>
    </form>
  {/if}
</div>

<style>
  .viewas-bar {
    --tint: var(--color-warm);
    position: sticky; top: 0; z-index: 60; box-sizing: border-box; height: var(--viewas-h, 56px);
    display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: 0 var(--space-4);
    background: color-mix(in srgb, var(--tint) 22%, var(--color-surface)); color: var(--color-text); border-bottom: 1px solid var(--tint);
  }
  .who { min-width: 0; line-height: 1.25; overflow: hidden; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; }
  form { margin: 0; flex: none; }
  .button { flex: none; margin: 0; min-height: 44px; padding-block: 0; padding-inline: var(--space-5); display: inline-flex; align-items: center; }
  /* Bright and the same in both themes, never the admin bar's amber. Its button is a light fill; hover drops the fill and keeps an outline. */
  .visiting { background: var(--visiting); color: var(--visiting-ink); border-bottom-color: var(--visiting-ink); }
  .visiting .button {
    --button-color: var(--visiting-ink); --button-hover-bg: var(--visiting); --button-hover-fg: var(--visiting-ink);
    background: var(--visiting-button); color: var(--visiting-button-ink); border-color: var(--visiting-button); font-weight: 600;
  }
  :global(html:has(.viewas-bar)) { scroll-padding-top: 56px; } /* jump links land below it; CollapsibleBar adds its own height */
</style>
