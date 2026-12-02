<script lang="ts">
  import { page } from '$app/state';
  import SignInBox from '#lib/components/SignInBox.svelte';
  import type { PageData } from './$types';
  // The sign-in form posts to /login?/login and stays here (enhance), so its result lands in `form`.
  let { data, form }: { data: PageData; form: { error?: string } | null } = $props();

  const FEATURES = [
    ['Coffees and backlog', "what's open, frozen, up next"],
    ['Stats', 'leaderboards, habits, spend, sweet spots'],
    ['Recaps', 'your year in coffee, shareable'],
    ['Recipes, water, gear', 'what works, by coffee'],
    ['Pick for me', "can't decide? spin for it"]
  ];
</script>

<svelte:head>
  <title>Bean Tracker</title>
</svelte:head>

<div class="home">
  <section class="intro">
    <h1>Track every bag and every brew</h1>
    <p>A home for your coffee: what's open, what's next, and how it brewed. Brews come in from Bean Conqueror.</p>
    <ul class="features">
      {#each FEATURES as [name, what] (name)}
        <li class="card"><strong>{name}</strong><span class="what">{what}</span></li>
      {/each}
      <li class="guide"><a class="card" href="/help"><strong>Read the guide</strong><span class="what">first steps and how-tos</span></a></li>
    </ul>
  </section>
  <section class="box">
    <SignInBox
      discordEnabled={data.discordEnabled}
      signupMode={data.signupMode}
      error={form?.error ?? data.discordError}
      redirectTo={page.url.searchParams.get('redirectTo') ?? ''}
      passwordOpen={!!form?.error}
    />
  </section>
</div>

<style>
  .home {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--space-6);
    align-items: start;
  }
  /* Phone: the sign-in box stacks first. */
  .box {
    order: -1;
  }
  .features {
    list-style: none;
    padding: 0;
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--space-3);
  }
  .features li {
    display: grid; /* the guide's link fills its cell; equal heights per row */
  }
  .features .card {
    padding: var(--space-3);
  }
  .features li.card:hover {
    transform: none;
    box-shadow: var(--shadow); /* only the guide card is a link */
  }
  .features strong {
    display: block;
    color: var(--color-accent);
  }
  .what {
    display: block;
    color: var(--color-text-muted);
  }
  @media (min-width: 768px) {
    .home {
      grid-template-columns: minmax(0, 38rem) minmax(18rem, 24rem);
      justify-content: start;
    }
    .box {
      order: 0;
    }
    .features {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
