<script lang="ts" module>
  export const VIS_SECTIONS = [['coffees', 'Coffees and backlog'], ['stats', 'Stats'], ['recaps', 'Recaps'], ['recipes', 'Recipes'], ['water', 'Water'], ['gear', 'Gear'], ['pick', 'Pick for me']] as const;
</script>

<script lang="ts">
  // Renders inside the caller's <form>: posts `visibility` and one `section` per checked chip.
  let { visibility = $bindable('private'), sections = $bindable([]) }: { visibility: 'public' | 'private'; sections: string[] } = $props();
</script>

<div class="chart-panel">
  <h2 class="stat-label">Who can see your site</h2>
  <div class="tab-group" role="group" aria-label="Visibility">
    {#each [['private', 'Private'], ['public', 'Public']] as const as [value, label] (value)}
      <button type="button" aria-pressed={visibility === value} onclick={() => (visibility = value)}>{label}</button>
    {/each}
  </div>
  <input type="hidden" name="visibility" value={visibility} />
  <p class="text-muted">Public lets visitors open the checked sections of your page. Private hides all of them. Signed in as you, you always see everything.</p>
  <div class="vis-sections" role="group" aria-label="Public sections">
    {#each VIS_SECTIONS as [key, label] (key)}
      <label><input type="checkbox" name="section" value={key} bind:group={sections} disabled={visibility === 'private'} /> {label}</label>
    {/each}
  </div>
  <!-- Disabled checkboxes don't post; Private keeps them checked, so send them as hidden fields. -->
  {#if visibility === 'private'}{#each sections as key (key)}<input type="hidden" name="section" value={key} />{/each}{/if}
  <p class="text-muted">Coffee names from hidden sections still show elsewhere, without links.</p>
</div>

<style>
  .vis-sections { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin: var(--space-3) 0; }
  .vis-sections label { display: inline-flex; align-items: center; gap: var(--space-2); min-height: 44px; }
  .vis-sections label:has(:disabled) { color: var(--color-text-muted, inherit); }
</style>
