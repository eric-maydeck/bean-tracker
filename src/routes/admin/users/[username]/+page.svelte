<script lang="ts">
  import AccountView from './AccountView.svelte';
  let { data, form } = $props();
</script>

<!-- The view seeds its form state from data once, so each account gets a fresh view. -->
{#key data.id}<AccountView {data} {form} />{/key}
