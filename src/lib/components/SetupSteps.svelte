<script lang="ts">
  const LABELS = ['Sign in', 'Your name', 'Privacy', 'Basics', 'Import from BQ', 'Add a coffee'];
  // links: step number -> url for steps the user may revisit (the wizard's visited steps).
  // locked: steps after the current one are plain text (the privacy step while it can't be saved).
  let { current, links = {}, locked = false }: { current: 1 | 2 | 3 | 4 | 5 | 6; links?: Record<number, string>; locked?: boolean } = $props();
</script>

<nav aria-label="Sign-up steps">
  <p class="stat-label">Step {current} of 6</p>
  <ol class="steps">
    {#each LABELS as label, i (label)}
      <li class:current={i + 1 === current} aria-current={i + 1 === current ? 'step' : undefined}>{#if links[i + 1] && i + 1 !== current && !(locked && i + 1 > current)}<a href={links[i + 1]}>{label}</a>{:else}{label}{/if}</li>
    {/each}
  </ol>
</nav>

<style>
  .steps { list-style: none; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); padding: 0; margin: var(--space-2) 0 var(--space-4); color: var(--color-text-muted); font-size: 0.85rem; }
  .steps .current { color: var(--color-accent); font-weight: 600; }
  .steps li { display: inline-flex; align-items: center; min-height: 44px; }
  @media (max-width: 640px) { .steps li:not(.current) { display: none; } }
</style>
