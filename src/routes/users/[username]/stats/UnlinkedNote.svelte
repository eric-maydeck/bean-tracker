<script lang="ts">
  import { R } from '#lib/paths.ts';
  import { page } from '$app/state';
  import { labelTip } from '#lib/components/labelTip.ts';

  // After a BQ bean's name that isn't linked to a coffee: the owner gets a link to the bean triage list (Account, BQ).
  const TIP = "This BQ bean isn't linked to a coffee on the Coffees page.";
  const label = $derived(page.data.canEdit ? 'Link the coffee' : 'Not linked');
</script>

{' · '}{#if page.data.canEdit}<a href="{page.data.home}{R.account}/bean-conqueror#not-tracked" use:labelTip={TIP}>{label}</a>{:else}<span use:labelTip={TIP}>{label}</span>{/if}
