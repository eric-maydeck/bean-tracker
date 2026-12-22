<script lang="ts">
  import { page } from '$app/state';
  import { R } from '#lib/paths.ts';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import TipBody from '#lib/components/TipBody.svelte';
  import { placeTip } from '#lib/components/modeTip.ts';

  // A BQ bean's name that isn't linked to a coffee: a click-for-explanation trigger (like "Always all brews");
  // the tip links the owner to the bean triage list (Account, BQ).
  let { name }: { name: string } = $props();
  const uid = $props.id();
  const id = `unlinked-${uid}`;
</script>

<button class="mode-tip-button unlinked-name" popovertarget={id} aria-describedby={id}
  ><span class="tip-text"><CoffeeName text={name} /></span><Icon name="question" /></button
><span class="mode-tip unlinked-tip" {id} popover onbeforetoggle={placeTip}
  ><TipBody tip={{ title: 'Not linked', lines: ["This BQ bean isn't linked to a coffee on the Coffees page."] }} />{#if page.data.canEdit}<a class="tip-link" href="{page.data.home}{R.account}/bean-conqueror#not-tracked">Link the coffee</a>{/if}</span
>

<style>
  /* The tip sits inside name lines (nowrap, bold, centered, uppercase in places): it keeps the plain tip look. */
  .unlinked-tip {
    white-space: normal;
    font-weight: normal;
    text-align: start;
    text-transform: none;
    letter-spacing: normal;
  }
</style>
