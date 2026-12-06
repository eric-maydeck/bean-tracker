<script lang="ts">
  import { page } from '$app/state';
  const home = $derived(page.data.home);
  // "Coffee added!" popup after an Add. Set `slug` to show it (a new slug
  // restarts it): 3s fully visible (5s on touch screens, which can't hover),
  // then a 400ms fade, then gone. Pointer or focus inside pauses the countdown
  // (and cancels a fade); leaving resumes it with at least 2s left.
  // `undo` (a clone/add's reverse: delete it) adds an Undo button; it runs, then the prompt closes.
  // `message` and `href` serve other popups (a copy to my account): the text, and where Open goes (default: the coffee).
  let { slug = $bindable(null), undo, message = 'Coffee added!', href }: { slug?: string | null; undo?: () => Promise<unknown> | unknown; message?: string; href?: string } = $props();

  let fading = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let remaining = 0;
  let startedAt = 0;
  let paused = false;

  function run() {
    startedAt = Date.now();
    timer = setTimeout(() => {
      fading = true;
      timer = setTimeout(() => (slug = null), 400);
    }, remaining);
  }
  function pause() {
    if (paused) return;
    paused = true;
    clearTimeout(timer);
    remaining = fading ? 0 : remaining - (Date.now() - startedAt);
    fading = false;
  }
  // Only once neither the pointer nor focus is inside.
  function resume(e: Event) {
    const el = e.currentTarget as HTMLElement;
    if (!paused || el.matches(':hover') || el.contains(document.activeElement)) return;
    paused = false;
    remaining = Math.max(remaining, 2000);
    run();
  }

  $effect(() => {
    if (!slug) return;
    remaining = matchMedia('(hover: none)').matches ? 5000 : 3000;
    paused = fading = false;
    run();
    return () => clearTimeout(timer);
  });
</script>

{#if slug}
  {#key slug}
    <div class="added-toast" class:fading role="status" onmouseenter={pause} onmouseleave={resume} onfocusin={pause} onfocusout={resume}>
      {message}
      <a class="button button-ghost" href={href ?? `${home}/coffees/${slug}`} onclick={() => (slug = null)}>Open</a>
      {#if undo}<button class="button button-ghost" type="button" onclick={async () => { slug = null; await undo(); }}>Undo</button>{/if}
      <button class="button button-ghost" type="button" onclick={() => (slug = null)}>Close</button>
    </div>
  {/key}
{/if}

<style>
  /* The look of /coffees' .refresh-toast, top center. */
  .added-toast {
    position: fixed;
    top: calc(var(--space-5) + env(safe-area-inset-top, 0px));
    left: 50%;
    z-index: 110; /* above the Pick Rules modal (101), which a copy popup opens over */
    transform: translateX(-50%);
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-5);
    border-radius: var(--radius);
    background: var(--color-text);
    color: var(--color-surface);
    box-shadow: var(--shadow-hover);
    font-weight: 600;
    font-size: 1.1rem;
    white-space: nowrap;
    animation: added-toast-in 150ms ease-out;
  }
  .added-toast.fading {
    opacity: 0;
    transition: opacity 400ms ease-in;
  }
  .added-toast .button {
    --button-color: var(--color-surface);
    --button-hover-fg: var(--color-text);
    margin: 0;
  }
  @keyframes added-toast-in {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .added-toast {
      animation: none;
    }
    .added-toast.fading {
      transition: none;
    }
  }
</style>
