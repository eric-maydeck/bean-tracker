<script lang="ts">
  // Shown on /invite and /signup to someone already signed in: nothing here touches the invite.
  let { username }: { username: string } = $props();
</script>

<h1>You already have an account</h1>
<p>You're signed in as {username}.</p>
<div class="actions">
  <a class="button" href="/users/{username}/coffees">Go to your coffees</a>
  <form method="POST" action="/login?/logout">
    <button class="button button-secondary" type="submit">Not you? Sign out</button>
  </form>
</div>

<style>
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
  .actions :global(.button) { margin: 0; min-height: 44px; display: inline-flex; align-items: center; }
</style>
