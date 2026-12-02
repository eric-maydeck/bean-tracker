<script lang="ts" module>
  export const VIS_SECTIONS = [['coffees', 'Coffees and backlog'], ['stats', 'Stats'], ['recaps', 'Recaps'], ['recipes', 'Recipes'], ['water', 'Water'], ['gear', 'Gear'], ['pick', 'Pick for me']] as const;
</script>

<script lang="ts">
  // Renders inside the caller's <form>: posts `visibility` and one `section` per checked chip.
  let { visibility = $bindable('private'), sections = $bindable([]) }: { visibility: 'public' | 'private'; sections: string[] } = $props();
</script>

<div class="chart-panel">
  <h2 class="stat-label">Who can see your site</h2>
  <div class="seg-row" role="radiogroup" aria-label="Visibility">
    {#each [['private', 'Private'], ['public', 'Public']] as const as [value, label] (value)}
      <label class="seg"><input type="radio" name="visibility" {value} bind:group={visibility} />{label}</label>
    {/each}
  </div>
  <p class="text-muted">Public lets visitors open the checked sections of your page. Private hides all of them. Signed in as you, you always see everything.</p>
  <div class="vis-sections" role="group" aria-label="Public sections">
    {#each VIS_SECTIONS as [key, label] (key)}
      <label class="seg"><input type="checkbox" name="section" value={key} bind:group={sections} disabled={visibility === 'private'} />{label}</label>
    {/each}
  </div>
  <!-- Disabled checkboxes don't post; Private keeps them checked, so send them as hidden fields. -->
  {#if visibility === 'private'}{#each sections as key (key)}<input type="hidden" name="section" value={key} />{/each}{/if}
  <p class="text-muted">Coffee names from hidden sections still show elsewhere, without links.</p>
</div>

<style>
  /* Selectable on/off chip: RecipeEditor's .chip look (accent fill when checked); the native input sits invisible on top. */
  .seg-row, .vis-sections { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: var(--space-3) 0; }
  .seg { position: relative; display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; min-height: 44px; padding: 0 var(--space-4); border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface); white-space: nowrap; cursor: pointer; }
  .seg input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: inherit; }
  .seg:has(input:checked) { background: var(--color-accent); color: var(--color-accent-contrast); border-color: var(--color-accent); }
  .seg:has(input:focus-visible) { outline: 2px solid var(--color-accent); outline-offset: 2px; }
  .seg:has(input:disabled) { opacity: 0.6; cursor: not-allowed; }
</style>
