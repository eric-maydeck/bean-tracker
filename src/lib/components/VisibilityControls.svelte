<script lang="ts" module>
  export const VIS_SECTIONS = [['coffees', 'Coffees and backlog'], ['stats', 'Stats'], ['recaps', 'Recaps'], ['recipes', 'Recipes'], ['water', 'Water'], ['gear', 'Gear'], ['pick', 'Pick for me']] as const;
</script>

<script lang="ts">
  // Renders inside the caller's <form>: posts `visibility` and one `section` per checked chip.
  // `who` (the admin page) names the person instead of speaking to them.
  let { visibility = $bindable('private'), sections = $bindable([]), who }: { visibility: 'public' | 'private'; sections: string[]; who?: string } = $props();
  const none = $derived(visibility === 'public' && !sections.length);
</script>

<div class="chart-panel">
  <h2 class="stat-label">{who ? `Who can see ${who}'s site` : 'Who can see your site'}</h2>
  <div class="chips" role="radiogroup" aria-label="Visibility">
    {#each [['private', 'Private'], ['public', 'Public']] as const as [value, label] (value)}
      <label class="toggle-chip"><input type="radio" name="visibility" {value} bind:group={visibility} />{label}</label>
    {/each}
  </div>
  <p class="text-muted">Public lets visitors open the checked sections of {who ? 'the' : 'your'} page. Private hides all of them.{who ? '' : ' Signed in as you, you always see everything.'}</p>
  <div class="chips" role="group" aria-label="Public sections">
    {#each VIS_SECTIONS as [key, label] (key)}
      <label class="toggle-chip"><input type="checkbox" name="section" value={key} bind:group={sections} disabled={visibility === 'private'} />{label}</label>
    {/each}
  </div>
  <p class="notice vis-summary {none ? 'notice-urgent' : visibility === 'public' ? 'notice-fresh' : ''}" aria-live="polite" role={none ? 'alert' : undefined}>
    {#if visibility === 'private'}Visitors see nothing. {who ? 'The' : 'Your'} pages are private.
    {:else if sections.length}Visitors can see: {VIS_SECTIONS.filter(([k]) => sections.includes(k)).map(([, l]) => l).join(', ')}.
    {:else}Pick at least one section to make public, or choose Private.{/if}
  </p>
  <!-- Disabled checkboxes don't post; Private keeps them checked, so send them as hidden fields. -->
  {#if visibility === 'private'}{#each sections as key (key)}<input type="hidden" name="section" value={key} />{/each}{/if}
  <p class="text-muted">Coffee names from hidden sections still show elsewhere, without links.</p>
</div>

<style>
  .vis-summary { max-width: none; padding: var(--space-2) var(--space-3); margin: var(--space-3) 0; }
  .chips { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: var(--space-3) 0; }
  .chips :global(.toggle-chip) { width: auto; padding: 0 var(--space-4); }
  .chips :global(.toggle-chip:has(input:disabled)) { opacity: 0.6; cursor: not-allowed; }
</style>
