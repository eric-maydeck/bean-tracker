<script lang="ts">
  import { page } from '$app/state';
  import { asDateFormat } from '#lib/localDate.ts';
  import { formatBag } from '#lib/grams.ts';
  import { usd } from '#lib/money.ts';
  import { formatDate } from '#lib/formatDate.ts';
  import { enhance } from '$app/forms';
  import { postAction } from '#lib/postAction.ts';
  import { showToast } from '#lib/toast.svelte.ts';
  import { commitChanges } from '#lib/coffeeToast.ts';
  import AddedToast from '#lib/components/AddedToast.svelte';
  import { goto } from '$app/navigation';
  import { refreshTracked } from '#lib/urlState.ts';
  import { UNTRACKED_CAP, accountQuery } from '#lib/accountUrl.ts';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import CoffeeForm from '#lib/components/CoffeeForm.svelte';
  import LinkPicker from '#lib/components/LinkPicker.svelte';
  import { linkPickerGroups, cap, type LinkableCoffee } from '#lib/linkPicker.ts';
  import type { UnmatchedBean } from '#lib/server/beanconqueror.ts';
  import type { CoffeeRow } from '#lib/types.ts';
  import type { ComponentProps } from 'svelte';
  const home = $derived(page.data.home);

  type FormProps = ComponentProps<typeof CoffeeForm>;
  let { unmatched, linkable, roastLevels, roasters, roasterImages, origins, processingMethods, restHistory, subscriptions, showAll = false, formError = null }: {
    showAll?: boolean;
    unmatched: { beans: UnmatchedBean[]; total: number };
    linkable: LinkableCoffee[];
    roastLevels: FormProps['roastLevels'];
    roasters: FormProps['roasters'];
    roasterImages: FormProps['roasterImages'];
    origins: FormProps['origins'];
    processingMethods: FormProps['processingMethods'];
    restHistory: FormProps['restHistory'];
    subscriptions: FormProps['subscriptions'];
    formError?: string | null;
  } = $props();

  let createBean = $state<UnmatchedBean | null>(null);
  // Which row has its Link picker open. Inline action state, like the Create modal: never in the URL.
  let linkingId = $state<string | null>(null);
  let linkCoffeeId = $state<number | null>(null);
  // A failed Link (e.g. already linked) is shown by the open picker, not as a page-level form error.
  let linkError = $state<string | null>(null);

  function prefillFor(bean: UnmatchedBean): Partial<CoffeeRow> {
    return {
      roaster: bean.roaster ?? '',
      coffee_name: bean.name,
      origin: bean.origin,
      processing: bean.processing,
      amount_g: bean.weightG,
      cost: bean.cost,
      roast_date: bean.roastDate,
      decaf: bean.decaffeinated ? 1 : 0,
      // A new coffee is a blend only when BQ says so; a missing mix stays single origin.
      blend: bean.blend === 'Blend' ? 1 : 0
    };
  }

  // The create action returns the new coffee's id and slug: the same "Coffee added! Open it?" prompt as the coffee pages.
  let addedSlug = $state<string | null>(null);
  let addedId = $state<number | null>(null);
  const undoAdded = $derived(addedId ? async () => {
    try {
      await commitChanges(home, [{ id: addedId!, statusAction: 'delete' }]);
      await refreshTracked();
      showToast('Undone.');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not undo that.');
    }
  } : undefined);

  async function closeCreate() {
    const f = page.form;
    addedSlug = f && 'slug' in f ? String(f.slug) : null;
    addedId = f && 'id' in f && typeof f.id === 'number' && f.id > 0 ? f.id : null;
    createBean = null;
    await refreshTracked();
  }
  const shown = $derived(showAll ? unmatched.beans : unmatched.beans.slice(0, UNTRACKED_CAP));
  const toggle = () => goto((accountQuery({ untracked: showAll ? undefined : 'all' }) || `${home}/account/bean-conqueror`) + page.url.hash, { replace: true, reset: false });
  const facts = (b: UnmatchedBean) => [
    b.roaster ?? 'Unknown roaster', b.origin, b.processing, b.roastDate ?? 'No roast date',
    // A frozen bag: what Create will fill in.
    ...(b.portions > 1 ? [`Split into ${b.portions} for freezing`, b.weightG != null && formatBag(b.weightG, null), b.cost != null && usd(b.cost)] : [])
  ].filter(Boolean).join(' · ');
</script>

{#if unmatched.total > 0}
  <HeadingAnchor id="not-tracked" level={3}>Not yet tracked ({unmatched.total})</HeadingAnchor>
  <p class="text-muted">Beans in Bean Conqueror with no coffee here yet. Create one, or link it to a coffee you already have.</p>
  {#if shown.length < unmatched.total}<p class="text-muted">Showing {shown.length} of {unmatched.total}.</p>{/if}
  <ul class="triage">
    {#each shown as bean (bean.id)}
      <li class="triage-row">
        <div class="triage-title">
          <strong><CoffeeName name={bean.name} /></strong>
          {#if bean.decaffeinated}<span class="badge badge-decaf">Decaf</span>{/if}
        </div>
        <div class="text-muted">{facts(bean)}</div>
        {#if bean.likelyMatch}
          <p class="text-muted">
            Possibly already tracked as <a href={`${home}/coffees/${bean.likelyMatch.slug}`}><CoffeeName name={bean.likelyMatch.coffeeName} /></a>
            ({bean.likelyMatch.roastDate ? `Roasted ${formatDate(bean.likelyMatch.roastDate)}` : 'No roast date'} · {cap(bean.likelyMatch.status)})
          </p>
        {/if}
        {#if linkingId === bean.id}
          {@const groups = linkPickerGroups({ roaster: bean.roaster, likelyMatchId: bean.likelyMatch?.id ?? null }, linkable, asDateFormat(page.data.dateFormat))}
          <form
            class="link-picker"
            method="POST"
            action="?/linkBeanConqueror"
            use:enhance={() => {
              const coffee = linkable.find((c) => c.id === linkCoffeeId);
              return async ({ result, update }) => {
                if (result.type === 'failure') {
                  linkError = String(result.data?.error ?? 'Could not link that bean');
                  return;
                }
                linkError = null;
                await update({ navigate: false });
                if (result.type !== 'success') return;
                linkingId = null;
                if (coffee) showToast(`Linked "${bean.name}" to "${coffee.coffee_name}".`, { undo: () => postAction('?/unlinkBeanConqueror', { coffeeId: coffee.id }) });
              };
            }}
          >
            <input type="hidden" name="beanId" value={bean.id} />
            <LinkPicker {groups} label={`Coffee to link ${bean.name} to`} bind:value={linkCoffeeId} />
            {#if linkError}<p class="badge badge-urgent" role="alert"><CoffeeName text={linkError} /></p>{/if}
            <div class="action-buttons candidate-actions link-picker-actions">
              <button class="button" type="submit" disabled={linkCoffeeId == null}>Link</button>
              <button class="button button-secondary" type="button" onclick={() => { linkingId = null; linkError = null; }}>Cancel</button>
            </div>
          </form>
        {:else}
          <div class="action-buttons candidate-actions">
            <button class="button button-secondary" type="button" onclick={() => (createBean = bean)}>Create</button>
            <button class="button button-secondary" type="button" onclick={() => { linkingId = bean.id; linkCoffeeId = null; linkError = null; }}>Link</button>
            <form method="POST" action="?/dismissBeanConqueror" use:enhance={() => async ({ result, update }) => {
              await update({ navigate: false });
              if (result.type === 'success') showToast(`Dismissed "${bean.name}".`, { undo: () => postAction('?/undismissBeanConqueror', { id: bean.id }) });
            }}>
              <input type="hidden" name="id" value={bean.id} />
              <button class="button button-danger" type="submit">Dismiss</button>
            </form>
          </div>
        {/if}
      </li>
    {/each}
  </ul>
  {#if unmatched.beans.length > UNTRACKED_CAP}
    <p><button class="button button-secondary triage-more" type="button" onclick={toggle}>{showAll ? 'Show fewer' : `Show ${unmatched.beans.length - UNTRACKED_CAP} more`}</button></p>
  {/if}
{/if}

<AddedToast bind:slug={addedSlug} undo={undoAdded} />

{#if createBean}
  <div class="modal-backdrop">
    <div class="modal">
      <h2>Create coffee from <CoffeeName name={createBean.name} /></h2>
      <CoffeeForm
        prefill={prefillFor(createBean)}
        {roastLevels}
        {roasters}
        {roasterImages}
        {origins}
        {processingMethods}
        {restHistory}
        {subscriptions}
        {formError}
        beanConquerorId={createBean.id}
        oncancel={() => (createBean = null)}
        onsuccess={closeCreate}
      />
    </div>
  </div>
{/if}

<style>
  .triage-more { min-width: 9rem; min-height: 44px; margin: 0; }
  .triage { list-style: none; padding: 0; margin: 0 0 var(--space-3); }
  .triage-row { padding: var(--space-3) 0; border-bottom: 1px solid var(--color-border); }
  .triage-row:last-child { border-bottom: 0; }
  .triage-row > :global(*) { margin-block: 0 var(--space-2); }
  .triage-row > :global(.candidate-actions), .triage-row > :global(.link-picker) { margin-top: var(--space-4); }
  .triage-title { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-2); overflow-wrap: anywhere; }
  .triage-row > .text-muted { overflow-wrap: anywhere; }
</style>
