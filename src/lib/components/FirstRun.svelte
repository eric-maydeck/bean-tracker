<script lang="ts">
  // The account's own empty page: three next steps. A wizard account (new sign-up) goes through its setup steps; any
  // other account (the owner) imports from its account page and adds through the coffees modal.
  let { home, wizard, onAdd }: { home: string; wizard: boolean; onAdd?: () => void } = $props();
</script>

<section class="card first-run">
  <h2>Nothing here yet.</h2>
  <div class="actions">
    <a class="button" href={wizard ? `${home}/setup?step=import` : `${home}/account/bean-conqueror`}>Import from Bean Conqueror</a>
    {#if onAdd}
      <button class="button button-secondary" type="button" onclick={onAdd}>Add a coffee</button>
    {:else}
      <a class="button button-secondary" href={wizard ? `${home}/setup?step=coffee` : `${home}/coffees`}>Add a coffee</a>
    {/if}
    <a class="button button-secondary" href="/help/how-sign-up#bring-in-your-coffee">Read the guide</a>
  </div>
</section>

<style>
  .first-run { display: flex; flex-direction: column; gap: var(--space-3); align-items: flex-start; }
  .first-run h2 { margin: 0; }
  .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
</style>
