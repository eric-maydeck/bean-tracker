<script lang="ts">
  import type { Snippet } from 'svelte';
  import FloatTip from '#lib/components/FloatTip.svelte';
  import StickyTipBody from '#lib/components/StickyTipBody.svelte';
  import TipBody, { type Tip } from '#lib/components/TipBody.svelte';
  import { StickyTip } from '#lib/stickyTip.ts';

  // A tile's "See details": a link-styled button in the tile header that opens a sticky tip (ui-rules 54, as GearPanel and the
  // origin map) by click, tap or Enter/Space. Never on hover (a pop-up under the pointer is an accessibility problem). The tip
  // stays until a click outside, Escape or a click on its text; its links stay clickable. `what` names the tile for screen readers.
  let { what, tip, values = false, children }: { what: string; tip?: Tip; values?: boolean; children?: Snippet } = $props();
  const uid = $props.id();
  const tipId = `see-${uid}`;
  let anchor: HTMLButtonElement | undefined = $state();
  let open = $state(false);
  const st = new StickyTip(() => (open = false));
  const toggle = () => {
    if (open) return st.close();
    st.keep();
    st.pinned = true;
    open = true;
  };
  $effect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!anchor?.contains(t) && !t.closest('.float-tip')) st.close();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      st.close();
      anchor?.focus();
    };
    // Focus leaving both the button and the tip closes it (a Tab past the tip's last link).
    const focusOut = (e: FocusEvent) => {
      const t = e.relatedTarget as Element | null;
      if (t && !anchor?.contains(t) && !t.closest('.float-tip')) st.close();
    };
    document.addEventListener('focusout', focusOut);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('focusout', focusOut);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', esc);
    };
  });
</script>

<button bind:this={anchor} type="button" class="see-details" aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? tipId : undefined} aria-label="See details: {what}" onclick={toggle}>See details</button>
{#if open && anchor}
  <FloatTip id={tipId} {anchor} reveal onclose={st.close}>
    <StickyTipBody sticky={st} {values}>{#if tip}<TipBody {tip} />{/if}{@render children?.()}</StickyTipBody>
  </FloatTip>
{/if}

<style>
  /* Same size and line height as the tile header it sits in, so it never changes the header's height.
     Global: the Rating tile's Edit / Rate link is the same link. */
  :global(.see-details) {
    flex: none;
    margin: -16px -10px;
    padding: 16px 10px; /* a 44px hit area (rule 4) around the small link, with no layout effect */
    border: 0;
    background: none;
    font: inherit;
    font-size: 0.72rem;
    line-height: 1.2;
    color: var(--color-accent);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  :global(.see-details:focus-visible) {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
</style>
