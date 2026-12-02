<script lang="ts">
  let { name, username }: { name: string; username: string } = $props();
</script>

<!-- Sticky at the top, in the flow: it never covers the page title. The layout sets --viewas-h so the sidebar and the recap reel start below it. -->
<div class="viewas-bar" role="region" aria-label="Viewing as someone">
  <span class="who">Viewing as <strong>{name}</strong>{#if name !== username}{' '}({username}){/if}</span>
  <form method="POST" action="/view-as/stop">
    <button class="button button-secondary" type="submit">Stop</button>
  </form>
</div>

<style>
  .viewas-bar {
    position: sticky; top: 0; z-index: 60; box-sizing: border-box; height: var(--viewas-h, 56px);
    display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: 0 var(--space-3);
    background: color-mix(in srgb, var(--color-warm) 22%, var(--color-surface)); color: var(--color-text); border-bottom: 1px solid var(--color-warm);
  }
  .who { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  form { margin: 0; flex: none; }
  .button { min-height: 44px; padding-block: 0; padding-inline: var(--space-5); display: inline-flex; align-items: center; }
</style>
