<script lang="ts">
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  // The site's own words by status; a specific message (e.g. "This account isn't available") wins over the generic line.
  const GENERIC = ['not found', 'forbidden', 'internal error', 'internal server error'];
  const status = $derived(page.status);
  const gone = $derived(status === 404 && page.error?.message === "This account isn't available");
  const hidden = $derived(status === 403 && page.error?.message === 'This section is private');
  const viewAs = $derived(status === 403 && page.error?.message === 'Not available while viewing as someone');
  const heading = $derived(viewAs ? 'Not available while viewing as someone' : gone ? 'Account not available' : hidden ? 'This section is private' : status === 404 ? 'Page not found' : status === 403 ? 'Not allowed' : status >= 500 ? 'Something went wrong' : 'Something went wrong');
  const fallback = $derived(status === 404 ? "That page doesn't exist, or it's not available." : status === 403 ? "You don't have access to this page." : 'Try again in a moment.');
  const message = $derived(viewAs ? 'Sign-in details, privacy and deleting the account stay with the person. Press Stop in the bar above to leave.' : gone ? 'This account was deleted or turned off.' : hidden ? 'The owner keeps this part of their site private.' :page.error?.message && !GENERIC.includes(page.error.message.toLowerCase()) ? page.error.message : fallback);
  const back = () => (history.length > 1 ? history.back() : goto('/'));
</script>

<svelte:head><title>Bean Tracker - {heading}</title></svelte:head>

<section class="error-page" data-error-status={status}>
  <h1>{heading}</h1>
  <p class="text-muted">{message}</p>
  <div class="error-actions">
    <button class="button button-secondary" type="button" onclick={back}>Back</button>
    <a class="button" href="/">Home</a>
  </div>
</section>

<style>
  .error-page { max-width: 32rem; margin: var(--space-6) 0; }
  .error-page p { margin: 0 0 var(--space-4); }
  .error-actions { display: flex; gap: var(--space-2); }
  .button { min-height: 44px; display: inline-flex; align-items: center; }
</style>
