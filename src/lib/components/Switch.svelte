<script lang="ts">
  // An on/off setting: a real checkbox underneath (role="switch"), so forms post it and keyboards and screen readers work.
  // The label is its accessible name (the visible text lives in the SettingRow beside it); the tap target is 44px.
  let { name, checked = $bindable(), disabled = false, label, onchange }: {
    name: string; checked: boolean; disabled?: boolean; label: string; onchange?: (v: boolean) => void;
  } = $props();
</script>

<label class="switch" class:disabled>
  <input type="checkbox" role="switch" {name} bind:checked {disabled} aria-label={label} onchange={() => onchange?.(checked)} />
  <span class="track" aria-hidden="true"></span>
</label>

<style>
  .switch { position: relative; display: inline-flex; align-items: center; justify-content: center; flex: none; width: 44px; min-height: 44px; cursor: pointer; }
  .switch.disabled { cursor: default; }
  .switch input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: inherit; }
  .track {
    position: relative; width: 40px; height: 24px; border-radius: 12px; pointer-events: none;
    background: color-mix(in srgb, var(--color-text-muted) 40%, var(--color-surface)); transition: background 0.15s;
  }
  .track::after {
    content: ''; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%;
    background: var(--color-accent-contrast); box-shadow: 0 1px 2px color-mix(in srgb, var(--color-text) 30%, transparent); transition: transform 0.15s;
  }
  input:checked + .track { background: var(--color-accent); }
  input:checked + .track::after { transform: translateX(16px); }
  input:focus-visible + .track { outline: 2px solid var(--color-accent); outline-offset: 2px; }
  input:disabled + .track { opacity: 0.4; }
  @media (prefers-reduced-motion: reduce) { .track, .track::after { transition: none; } }
</style>
