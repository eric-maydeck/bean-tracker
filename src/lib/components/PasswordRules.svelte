<script lang="ts">
  import { untrack } from 'svelte';
  import Icon from '#lib/components/Icon.svelte';
  import { PASSWORD_RULES } from '#lib/passwordRules.ts';
  // Live rules checklist under the password fields: always listed, neutral until the password has text. The "hard to guess" rule is checked on the server (zxcvbn stays off the client).
  let { pw, pw2, username = '', error = '' }: { pw: string; pw2: string; username?: string; error?: string } = $props();
  // The server's verdict on the submitted value: it goes away on the next edit. Parents remount this ({#key form}) per submit.
  const submitted = untrack(() => pw);
  const showError = $derived(!!error && pw === submitted);
  const name = $derived(username.trim().toLowerCase().length >= 3 ? username.trim().toLowerCase() : '');
  const rules = $derived([
    ...PASSWORD_RULES.map((r) => ({ text: r.text, met: r.test(pw) })),
    ...(name ? [{ text: "Doesn't include your username", met: !pw.toLowerCase().includes(name) }] : []),
    ...(pw2 ? [{ text: 'Passwords match', met: pw === pw2, urgent: true }] : [])
  ] as { text: string; met: boolean; urgent?: boolean }[]);
  const summary = $derived(`${rules.filter((r) => r.met).length} of ${rules.length} rules met`);
</script>

<ul class="pw-rules">
  {#each rules as r (r.text)}
    <li class:ok={pw && r.met} class:bad={r.urgent && !r.met}>
      {#if pw}<Icon name={r.met ? 'check' : 'x'} />{:else}<span class="dot" aria-hidden="true">•</span>{/if}
      {r.text}{#if pw}<span class="sr-only">{r.met ? ': met' : ': not met'}</span>{/if}
    </li>
  {/each}
</ul>
<span class="sr-only" aria-live="polite">{pw ? summary : ''}</span>
{#if showError}<p class="pw-error" role="alert"><Icon name="x" /> {error}</p>{/if}
<p class="pw-note">Must also be hard to guess; checked when you save.</p>

<style>
  .pw-rules { list-style: none; margin: 0; padding: 0; font-size: 0.9rem; color: var(--color-text-muted); }
  .pw-rules li { display: flex; align-items: center; gap: var(--space-1); }
  .pw-rules li.ok { color: var(--color-fresh); font-weight: 600; }
  .pw-rules :global(svg), .dot { width: 1em; height: 1em; text-align: center; line-height: 1; }
  .pw-note { margin: 0; font-size: 0.9rem; color: var(--color-text-muted); }
  .pw-rules li.bad, .pw-error { color: var(--color-urgent); font-weight: 600; }
  .pw-error { margin: 0; font-size: 0.9rem; display: flex; align-items: flex-start; gap: var(--space-1); }
  /* the X sits on the first line of a wrapped message */
  .pw-error :global(svg) { width: 1em; height: 1em; flex-shrink: 0; margin-top: calc((1lh - 1em) / 2); }
</style>
