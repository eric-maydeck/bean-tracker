<script lang="ts">
  import { page } from '$app/state';
  import SignInBox from '#lib/components/SignInBox.svelte';
  let { form, data } = $props();
</script>

<svelte:head>
  <title>Bean Tracker - Sign In</title>
</svelte:head>

<h1>Sign in</h1>

<div class="box">
  <SignInBox
    heading={false}
    discordEnabled={data.discordEnabled}
    signupMode={data.signupMode}
    error={form?.error ?? data.discordError}
    redirectTo={page.url.searchParams.get('redirectTo') ?? ''}
    passwordOpen={!!form?.error || data.passwordOpen}
  />
</div>

<style>
  .box {
    max-width: 28rem;
  }
</style>
