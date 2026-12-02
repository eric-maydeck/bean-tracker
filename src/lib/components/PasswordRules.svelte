<script lang="ts">
  import Icon from '#lib/components/Icon.svelte';
  // Live rules checklist under the password fields; silent until the password has text. The "hard to guess" rule is checked on the server (zxcvbn stays off the client).
  let { pw, pw2, username = '' }: { pw: string; pw2: string; username?: string } = $props();
  const name = $derived(username.trim().toLowerCase().length >= 3 ? username.trim().toLowerCase() : '');
  const rules = $derived([
    { text: '12 characters or more', met: pw.length >= 12 },
    ...(name ? [{ text: "Doesn't include your username", met: !pw.toLowerCase().includes(name) }] : []),
    ...(pw2 ? [{ text: 'Passwords match', met: pw === pw2 }] : [])
  ]);
  const summary = $derived(`${rules.filter((r) => r.met).length} of ${rules.length} rules met`);
</script>

{#if pw}
  <ul class="pw-rules">
    {#each rules as r (r.text)}
      <li class:ok={r.met}><Icon name={r.met ? 'check' : 'x'} /> {r.text}<span class="sr-only">{r.met ? ': met' : ': not met'}</span></li>
    {/each}
  </ul>
  <span class="sr-only" aria-live="polite">{summary}</span>
{/if}
<p class="pw-note">Must also be hard to guess; checked when you save.</p>

<style>
  .pw-rules { list-style: none; margin: 0; padding: 0; font-size: 0.9rem; color: var(--color-text-muted); }
  .pw-rules li { display: flex; align-items: center; gap: var(--space-1); }
  .pw-rules li.ok { color: var(--color-fresh); font-weight: 600; }
  .pw-rules :global(svg) { width: 1em; height: 1em; }
  .pw-note { margin: 0; font-size: 0.9rem; color: var(--color-text-muted); }
</style>
