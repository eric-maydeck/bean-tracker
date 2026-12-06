<script module lang="ts">
  let booted = false; // client only: set once the first Pick page instance exists, so later ones are client-side navigations
</script>

<script lang="ts">
  import { at } from '#lib/paths.ts';
  import type { Game } from '#lib/pick/types.ts';
  import type { SharedLink } from '#lib/pick/shared.ts';
  import { afterNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import { currentParams } from '#lib/pageUrlState.ts';
  import { loadChoice, serializeChoice } from '#lib/rememberedChoice.ts';
  import { writeUrlParams } from '#lib/urlState.ts';
  import ShareButton from '#lib/components/ShareButton.svelte';
  import PreviewMeta from '#lib/components/PreviewMeta.svelte';
  import { pickPreview } from '#lib/linkPreview.ts';
  import PickForMe from './PickForMe.svelte';
  import { pickHref, pickParams, parseCoffees, parseDefaultRules, parseGame, parseProfile, parseRoll, parseCoffeeParam, parseCrit, parseName, parseRulesCode, parseSelect } from './pickUrl';
  const home = $derived(page.data.home);

  let { data } = $props();

  // The Pick for me game: `wheel` or `d20` once chosen; none = today's last game, else the D20.
  let explicitGame = $state<Game | undefined>(parseGame(currentParams(page.url)));
  // A shared link's rules: `profile=<name>` or `rules=default` (only while that is what is being played; Use my rules drops it).
  let explicitProfile = $state<string | undefined>(parseProfile(currentParams(page.url)));
  let explicitSelect = $state<string | undefined>(parseSelect(currentParams(page.url))); // a copy's landing: load this profile into the Rules panel, then drop it
  let explicitDefaults = $state(parseDefaultRules(currentParams(page.url)));
  let explicitCode = $state<string | undefined>(parseRulesCode(currentParams(page.url)));
  // Pick for me with the visitor's own list: `coffees=custom` in the URL, else the choice remembered 12h ('site' remembers an explicit switch back). A share link with rules shows the site's coffees.
  const COFFEES_KEY = 'bean-tracker-on-deck-coffees';
  const COFFEES_VALUES = ['custom', 'site'] as const;
  // The remembered choice, resolved before anything mounts: a share link never takes it, `coffees=` in the URL wins.
  function resolveCoffees(): 'custom' | 'site' | undefined {
    const p = currentParams(page.url);
    if (parseProfile(p) || parseRulesCode(p) || parseDefaultRules(p) || parseCoffeeParam(p) !== undefined) return undefined; // a shared result's coffee (`c`) is a site coffee
    try {
      return parseCoffees(p) ?? loadChoice(localStorage.getItem(COFFEES_KEY), COFFEES_VALUES, Date.now());
    } catch {
      return parseCoffees(p);
    }
  }
  // A client-side navigation resolves it at once. A direct load must hydrate the server's HTML (site coffees), so a remembered custom list holds PickForMe back until afterNavigate.
  const browser = !import.meta.env.SSR;
  const fresh = browser && booted;
  const holdFirst = browser && !booted && resolveCoffees() === 'custom';
  booted ||= browser;
  let coffeesChoice = $state<'custom' | 'site' | undefined>(fresh ? resolveCoffees() : parseCoffees(currentParams(page.url)));
  // A shared result to replay (view only, see PickForMe): `roll=<n>` and a crit's `c=<coffee id>`; dropped when the visitor leaves it.
  const parseLink = (p: URLSearchParams): SharedLink | undefined => { const l = { roll: parseRoll(p), c: parseCoffeeParam(p), name: parseName(p), crit: parseCrit(p) }; return l.roll || l.c || l.name ? l : undefined; };
  let explicitLink = $state<SharedLink | undefined>(parseLink(currentParams(page.url)));
  const leaveRoll = () => { explicitLink = undefined; };
  let enterList = $state(false); // the switch was just turned on: PickForMe opens the Enter coffees pop-up when no list is saved
  const custom = $derived(coffeesChoice === 'custom');
  function setCustom(on: boolean) {
    coffeesChoice = on ? 'custom' : 'site';
    enterList = on;
    leaveRoll();
    if (on) { explicitProfile = undefined; explicitCode = undefined; explicitDefaults = false; }
  }
  // What the Share button adds: the loaded profile, or the default rules (set by PickForMe once it is ready).
  let shareRules = $state<{ profile?: string; rulesCode?: string; defaultRules?: boolean }>();
  const sharePath = $derived(shareRules || custom ? at(home, pickHref(pickParams({ game: explicitGame, ...(custom ? {} : shareRules) }))) : undefined);
  // The link that replays a result: the page's share link plus the result (a custom list shares `coffees=custom`, its own list deciding the coffee).
  const resultPath = (game: Game, link: SharedLink) =>
    shareRules || custom ? at(home, pickHref(pickParams({ game, ...(custom ? { coffees: 'custom' } : shareRules), ...link }))) : undefined;
  let loaded = $state(false);

  afterNavigate(({ shallow, type, from }) => {
    if (shallow && type === 'goto') return;
    coffeesChoice = resolveCoffees();
    // Only within /pick (back/forward, the nav link): arriving, the mount already read it, and today's restored game may have landed since.
    if (from?.url.pathname === page.url.pathname) explicitGame = parseGame(currentParams(page.url));
    explicitProfile = parseProfile(currentParams(page.url));
    explicitDefaults = parseDefaultRules(currentParams(page.url));
    explicitSelect = parseSelect(currentParams(page.url));
    explicitCode = parseRulesCode(currentParams(page.url));
    if (type !== 'enter') explicitLink = parseLink(currentParams(page.url)); // not on the first load: the view may already have dropped an unusable link
    loaded = true;
  });

  $effect(() => {
    if (!loaded) return;
    writeUrlParams(pickParams({ game: explicitGame, select: explicitSelect, profile: explicitProfile, rulesCode: explicitCode, defaultRules: explicitDefaults, coffees: custom ? 'custom' : undefined, ...explicitLink }));
    try {
      if (coffeesChoice) localStorage.setItem(COFFEES_KEY, serializeChoice(coffeesChoice, Date.now()));
    } catch {
      // ignore — the choice still works for this visit, it just isn't remembered
    }
  });
</script>

<svelte:head>
  <title>Bean Tracker - Pick for me</title>
</svelte:head>
<PreviewMeta preview={pickPreview()} />

<div class="toolbar">
  <h1>Pick for me</h1>
  <ShareButton path={sharePath} />
</div>

<section class="detail-section">
  {#if loaded || !holdFirst}
  {#key `${custom}:${page.params.username}`}
  <!-- keyed on the account: another account's /pick is the same route, and the old one's rules and profiles must not carry over -->
  <PickForMe select={explicitSelect} onselected={() => (explicitSelect = undefined)} pick={data.pick} admin={page.data.canEdit} {custom} oncustom={setCustom} enter={enterList} shared={!custom && (explicitProfile || explicitCode || explicitDefaults) ? data.pick.shared : null} onunshare={() => { explicitProfile = undefined; explicitCode = undefined; explicitDefaults = false; }} bind:shareRules link={explicitLink} onleaveroll={leaveRoll} pathFor={resultPath} game={explicitGame} ongame={(g) => (explicitGame = g)} />
  {/key}
  {/if}
</section>
