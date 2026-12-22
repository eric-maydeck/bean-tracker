<script lang="ts">
  import { page } from '$app/state';
  import { R } from '#lib/paths.ts';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import TipBody from '#lib/components/TipBody.svelte';
  import { placeTip } from '#lib/components/modeTip.ts';

  // A BQ bean's name that isn't linked to a coffee: a click-for-explanation trigger (like "Always all brews"); the
  // tip names the bean in full and links the owner to the bean triage list (Account, BQ).
  // `line`: on a one-line row the name ends in "…" when cut, and the ? stays in view.
  let { name, line = false }: { name: string; line?: boolean } = $props();
  const uid = $props.id();
  const id = `unlinked-${uid}`;
</script>

<button class="mode-tip-button unlinked-name" class:line popovertarget={id} aria-describedby={id}
  ><span class="tip-text"><CoffeeName text={name} /></span><Icon name="question" /></button
><span class="mode-tip unlinked-tip" {id} popover onbeforetoggle={placeTip}
  ><TipBody tip={{ title: name, lines: ["This BQ bean isn't linked to a coffee on the Coffees page."] }} />{#if page.data.canEdit}<a class="tip-link" href="{page.data.home}{R.account}/bean-conqueror#not-tracked">Link the coffee</a>{/if}</span
>

<style>
  .line {
    display: inline-flex;
    align-items: baseline;
    max-width: 100%;
  }
  .line .tip-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .line :global(.icon) {
    flex: none;
  }
  /* The tip sits inside name lines (nowrap, bold, centered, uppercase in places): it keeps the plain tip look. */
  .unlinked-tip {
    white-space: normal;
    font-weight: normal;
    text-align: start;
    text-transform: none;
    letter-spacing: normal;
  }
</style>
