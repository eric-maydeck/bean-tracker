<script module lang="ts">
  let booted = false; // client only: set once the first Pick page instance exists, so later ones are client-side navigations
</script>

<script lang="ts">
  import { at } from '#lib/paths.ts';
  import type { Game, GameRules, Kind } from '#lib/pick/types.ts';
  import { resolveKind } from '#lib/pick/kindMemory.ts';
  import type { SharedLink } from '#lib/pick/shared.ts';
  import { afterNavigate } from '$app/navigation';
  import { tick, untrack } from 'svelte';
  import { page } from '$app/state';
  import { currentParams } from '#lib/pageUrlState.ts';
  import { loadChoice, serializeChoice } from '#lib/rememberedChoice.ts';
  import { writeUrlParams } from '#lib/urlState.ts';
  import ShareButton from '#lib/components/ShareButton.svelte';
  import PreviewMeta from '#lib/components/PreviewMeta.svelte';
  import { pickPreview } from '#lib/linkPreview.ts';
  import PickForMe from './PickForMe.svelte';
  import { createPickStore, type PickStore } from './store';
  import { pickParams, shareHref, parseBrewerKey, parseKind, parseCoffees, parseDefaultRules, parseGame, parseProfile, parseRoll, parseCoffeeParam, parseCrit, parseName, parseRulesCode, parseSelect } from './pickUrl';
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
  // Coffee or brewer: `pick=` in the URL, else a coffee link, else the Brewer side again if it was used in the last hour (kept per browser).
  const KIND_KEY = 'bean-tracker-pick-kind';
  function currentKind(): Kind {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(KIND_KEY);
    } catch {
      // blocked storage: no memory
    }
    return resolveKind(currentParams(page.url), stored, Date.now());
  }
  function rememberKind(k: Kind) {
    try {
      localStorage.setItem(KIND_KEY, serializeChoice(k, Date.now()));
    } catch {
      // as below: only not remembered
    }
  }
  // A client-side navigation resolves both at once. A direct load must hydrate the server's HTML (site coffees unless `pick=brewer`), so a remembered brewer side or custom list holds PickForMe back until afterNavigate.
  const browser = !import.meta.env.SSR;
  const fresh = browser && booted;
  const urlKind = parseKind(currentParams(page.url));
  const holdFirst = browser && !booted && (currentKind() === 'brewer' ? urlKind !== 'brewer' : resolveCoffees() === 'custom');
  booted ||= browser;
  let kind = $state<Kind>(fresh ? currentKind() : (urlKind ?? 'coffee'));
  let coffeesChoice = $state<'custom' | 'site' | undefined>(fresh ? resolveCoffees() : parseCoffees(currentParams(page.url)));
  // A shared result to replay (view only, see PickForMe): `roll=<n>` and a crit's `c=<coffee id>` or `b=<brewer key>`; dropped when the visitor leaves it.
  const parseLink = (p: URLSearchParams, k: Kind): SharedLink | undefined => {
    const l: SharedLink = { roll: parseRoll(p), ...(k === 'brewer' ? { b: parseBrewerKey(p) } : { c: parseCoffeeParam(p) }), name: parseName(p), crit: parseCrit(p) };
    return l.roll || l.c || l.b || l.name ? l : undefined;
  };
  let explicitLink = $state<SharedLink | undefined>(parseLink(currentParams(page.url), untrack(() => kind)));
  const leaveRoll = () => { explicitLink = undefined; };
  let enterList = $state(false); // the switch was just turned on: PickForMe opens the Enter coffees pop-up when no list is saved
  const custom = $derived(kind === 'coffee' && coffeesChoice === 'custom');
  function setCustom(on: boolean) {
    coffeesChoice = on ? 'custom' : 'site';
    enterList = on;
    leaveRoll();
    if (on) { explicitProfile = undefined; explicitCode = undefined; explicitDefaults = false; }
  }
  // The Pick switch. The game in play carries over; a shared link's rules and result belong to the side left behind.
  function setKind(k: Kind) {
    if (k === kind) return;
    explicitGame ??= 'd20';
    explicitProfile = explicitCode = explicitSelect = explicitLink = undefined;
    explicitDefaults = enterList = false;
    shareRules = undefined;
    kind = k;
    rememberKind(k); // choosing Coffee ends the brewer hour
    // The view remounts and takes the pressed button with it: put keyboard focus back on it.
    tick().then(() => document.querySelector<HTMLElement>('[aria-label="Pick"] [aria-pressed="true"]')?.focus());
  }
  // Each kind's saved state, both kept for the life of one load, so switching sides keeps what each had.
  const stores = $derived.by(() => {
    const admin = page.data.canEdit;
    return {
      coffee: createPickStore({ kind: 'coffee', admin, home, data: data.pick }),
      brewer: createPickStore({ kind: 'brewer', admin, home, data: data.pick.brewer })
    };
  });
  // Pending writes are sent on leaving, hiding the tab, or a new load rebuilding the stores. Not `onDestroy`, which also runs in SSR.
  $effect(() => {
    const s = stores;
    const flush = () => { s.coffee.flushToday(); s.brewer.flushToday(); };
    const vis = () => document.visibilityState === 'hidden' && flush();
    addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', vis);
    return () => { removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', vis); flush(); };
  });
  // What the Share button adds: the loaded profile, or the default rules (set by PickForMe once it is ready).
  let shareRules = $state<{ profile?: string; rulesCode?: string; defaultRules?: boolean }>();
  const sharePath = $derived(shareRules || custom ? at(home, shareHref(pickParams({ kind, game: explicitGame, ...(custom ? {} : shareRules) }))) : undefined);
  // The link that replays a result: the page's share link plus the result (a custom list shares `coffees=custom`, its own list deciding the coffee).
  const resultPath = (game: Game, link: SharedLink) =>
    shareRules || custom ? at(home, shareHref(pickParams({ kind, game, ...(custom ? { coffees: 'custom' } : shareRules), ...link }))) : undefined;
  let loaded = $state(false);

  afterNavigate(({ shallow, type, from }) => {
    if (shallow && type === 'goto') return;
    kind = currentKind();
    coffeesChoice = resolveCoffees();
    // Only within /pick (back/forward, the nav link): arriving, the mount already read it, and today's restored game may have landed since.
    if (from?.url.pathname === page.url.pathname) explicitGame = parseGame(currentParams(page.url));
    explicitProfile = parseProfile(currentParams(page.url));
    explicitDefaults = parseDefaultRules(currentParams(page.url));
    explicitSelect = parseSelect(currentParams(page.url));
    explicitCode = parseRulesCode(currentParams(page.url));
    if (type !== 'enter') explicitLink = parseLink(currentParams(page.url), kind); // not on the first load: the view may already have dropped an unusable link
    loaded = true;
  });

  $effect(() => {
    if (!loaded) return;
    writeUrlParams(pickParams({ kind, game: explicitGame, select: explicitSelect, profile: explicitProfile, rulesCode: explicitCode, defaultRules: explicitDefaults, coffees: custom ? 'custom' : undefined, ...explicitLink }));
    rememberKind(kind); // showing the coffee side ends the brewer hour, so a refresh of a coffee link stays on Coffee
    try {
      if (coffeesChoice && kind === 'coffee') localStorage.setItem(COFFEES_KEY, serializeChoice(coffeesChoice, Date.now()));
    } catch {
      // ignore — the choice still works for this visit, it just isn't remembered
    }
  });
</script>

<svelte:head>
  <title>Bean Tracker - Pick for me</title>
</svelte:head>
<PreviewMeta preview={pickPreview(urlKind)} />

<div class="toolbar">
  <h1>Pick for me</h1>
  <ShareButton path={sharePath} />
</div>

<section class="detail-section">
  {#if loaded || !holdFirst}
  {#key `${kind}:${custom}:${page.params.username}`}
  <!-- keyed on the account: another account's /pick is the same route, and the old one's rules and profiles must not carry over -->
  <PickForMe {kind} items={kind === 'brewer' ? data.pick.brewer.items : data.pick.coffees} store={stores[kind] as unknown as PickStore<GameRules>} date={data.pick.today} hidden={kind === 'brewer' && data.pick.brewer.hidden} onkind={setKind} onplay={() => kind === 'brewer' && rememberKind(kind)} select={explicitSelect} onselected={() => (explicitSelect = undefined)} admin={page.data.canEdit} {custom} oncustom={setCustom} enter={enterList} shared={!custom && (explicitProfile || explicitCode || explicitDefaults) ? data.pick.shared : null} onunshare={() => { explicitProfile = undefined; explicitCode = undefined; explicitDefaults = false; }} bind:shareRules link={explicitLink} onleaveroll={leaveRoll} pathFor={resultPath} game={explicitGame} ongame={(g) => (explicitGame = g)} />
  {/key}
  {/if}
</section>
