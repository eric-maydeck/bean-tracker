<script lang="ts">
  const LABELS = ['Sign in', 'Your name', 'Privacy', 'Basics', 'Import from BQ', 'Add a coffee'];
  let { current }: { current: 1 | 2 | 3 | 4 | 5 | 6 } = $props();
</script>

<nav aria-label="Sign-up steps">
  <p class="stat-label">Step {current} of 6</p>
  <ol class="steps">
    {#each LABELS as label, i (label)}
      <li class:current={i + 1 === current} aria-current={i + 1 === current ? 'step' : undefined}>{label}</li>
    {/each}
  </ol>
</nav>

<style>
  .steps { list-style: none; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); padding: 0; margin: var(--space-2) 0 var(--space-4); color: var(--color-text-muted); font-size: 0.85rem; }
  .steps .current { color: var(--color-accent); font-weight: 600; }
  @media (max-width: 640px) { .steps li:not(.current) { display: none; } }
</style>
