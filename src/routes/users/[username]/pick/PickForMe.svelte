<script lang="ts">
  import { page } from '$app/state';
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { labelTip } from '#lib/components/labelTip.ts';
  import { originWithFlag } from '#lib/countryFlags.ts';
  import { showToast } from '#lib/toast.svelte.ts';
  import { buildPool, resolveCrits } from '#lib/pick/pool.ts';
  import { boardMatches, fillBoard } from '#lib/pick/board.ts';
  import { DEFAULT_RULES, rulesDiffer } from '#lib/pick/rules.ts';
  import { cleanName, restoreSelected, type Profiles } from '#lib/pick/profiles.ts';
  import { customCoffees, customDefaults, customRules } from '#lib/pick/custom.ts';
  import { discard, freshToday, markBrewed, resetDay } from '#lib/pick/today.ts';
  import { sliceAt, wheelSlices } from '#lib/pick/wheel.ts';
  import { linkFor, resolveShared, type SharedLink } from '#lib/pick/shared.ts';
  import type { Game, PickCoffee, PickResult, PickRules, PickToday, Slot, WheelSlice } from '#lib/pick/types.ts';
  import { encodeRulesLink } from './pickUrl';
  import CustomList from './CustomList.svelte';
  import PickBoard from './PickBoard.svelte';
  import PickCard from './PickCard.svelte';
  import PickD20 from './PickD20.svelte';
  import PickRulesPanel from './PickRules.svelte';
  import PickWheel from './PickWheel.svelte';
  import ShareButton from '#lib/components/ShareButton.svelte';
  import { flushToday, loadCustomRules, loadCustomToday, loadList, loadProfiles, loadRules, loadSelected, loadToday, saveCustomRules, saveCustomToday, saveList, saveProfiles, saveRules, saveSelected, saveToday } from './store';
  const home = $derived(page.data.home);

  type Shared = { name: string; rules: PickRules; code?: string } | { name: string; missing: true } | { unreadable: true } | { defaults: true } | null;
  // `shared`: a share link's rules (a saved profile, or the defaults) or a profile that was not found; `onunshare` drops them from the URL.
  // `shareRules`: what the page's Share button adds for the rules in play.
  // `custom`: the visitor's own list of names (kept in this browser, for everyone) instead of the site's coffees; the page remounts this view to switch, so it never changes here.
  // `enter`: the switch was just turned on (open the Enter coffees pop-up when there is no list yet).
  // `link`: a share link's result, replayed once as a view-only result; `onleaveroll` drops it from the URL;
  // `pathFor` builds the link that replays a result (the page knows the rest of the view's params).
  let { select, onselected, pick, admin, custom, oncustom, enter, game: urlGame, ongame, shared, onunshare, shareRules = $bindable(), link, onleaveroll, pathFor }: {
    select?: string; onselected: () => void; // `select`: a profile to load and show in the Rules panel on arrival
    link?: SharedLink; onleaveroll: () => void; pathFor: (game: Game, link: SharedLink) => string | undefined;
    pick: { coffees: PickCoffee[]; today: string; rulesLast: unknown; profiles: unknown; savedRules: unknown; todayState: unknown; selectedProfile: unknown };
    admin: boolean; custom: boolean; oncustom: (on: boolean) => void; enter: boolean; game: Game | undefined; ongame: (g: Game) => void; shared: Shared; onunshare: () => void; shareRules?: { profile?: string; rulesCode?: string; defaultRules?: boolean };
  } = $props();
  // The URL's game (none in a bare link); the game in play falls back to the D20 until today's last game is restored.
  const game = $derived(urlGame ?? 'd20');
  // Who the shared rules are: a change of it (another profile=, or none) re-seeds the rules; a missing profile plays the visitor's own.
  const sharedKey = $derived(shared && 'rules' in shared ? `${shared.code ? 'c' : 'p'}:${shared.code ?? shared.name}` : shared && 'defaults' in shared ? 'defaults' : '');
  const sharedRules = $derived(shared && 'rules' in shared ? shared.rules : shared && 'defaults' in shared ? DEFAULT_RULES : null);
  // While shared rules are in play nothing is saved over the visitor's (or admin's) own rules; today's state still saves.
  const ownRules = () => loadRules(admin, admin ? pick.rulesLast : null);

  let list = $state<string[]>([]); // custom mode: the saved names (loaded on mount)
  let listOpen = $state(false);
  const coffees = $derived(custom ? customCoffees(list) : pick.coffees);
  const byId = $derived(new Map(coffees.map((c) => [c.id, c])));
  const names = $derived(new Map(coffees.map((c) => [c.id, c.name])));

  // Admins start from the server's values; visitors' live in localStorage, so they load after mount.
  let ready = $state(untrack(() => admin && !custom));
  let rules = $state<PickRules>(untrack(() => sharedRules ?? (admin && !custom ? loadRules(true, pick.rulesLast) : DEFAULT_RULES)));
  let today = $state<PickToday>(untrack(() => (custom ? freshToday(pick.today) : loadToday(admin, admin ? pick.todayState : null, pick.today))));
  let profiles = $state<Profiles>(untrack(() => (admin && !custom ? loadProfiles(true, pick.profiles, pick.savedRules) : {})));
  // The profile the rules came from (a base: further edits do not change it until Save). Remembered with the last rules; it comes back only while that profile still holds those rules.
  let selected = $state(untrack(() => (admin && !custom && !sharedRules ? restoreSelected(pick.selectedProfile, profiles) : '')));
  let storedSel = untrack(() => selected);
  let selBefore = '';
  let busy = $state(false);
  let rollAgain = $state(false);
  let panelOpen = $state(false); // never saved or restored: the panel starts closed
  let announce = $state('');
  let pendingRules = $state<PickRules | null>(null);
  let wheel = $state<PickWheel>();
  let dlg: HTMLDialogElement;
  let chosen = false; // A or B picked; otherwise a closed dialog is a cancel
  let rev = $state(0); // bumped on cancel so the panel re-reads `rules`
  let restored = false;
  let shown = $state(false); // result overlay (every width): opens ~1.5s after a fresh result lands, never for a restored one
  let landing = $state(false); // between the landing and the overlay: the inline card waits too
  let modalEl: HTMLDivElement | undefined = $state();
  let prevFocus: HTMLElement | null = null;
  // The wheel is as big as leaves Out for today on screen below it (never over 460px or under 320px): measured from the stage's top.
  let vh = $state(900);
  let stageEl: HTMLElement | undefined = $state();
  let outEl: HTMLElement | undefined = $state();
  let stageTop = $state(0);
  let outH = $state(0);
  let narrow = $state(false); // stacked (the card between the game and Out for today): no height budget for the wheel
  let measured = $state(false); // until measured the CSS estimate below sizes the wheel (no visible jump)
  const wheelMax = $derived(narrow ? 460 : Math.round(Math.max(320, Math.min(460, vh - stageTop - outH - 4))));
  const measure = () => {
    if (!stageEl || !outEl) return;
    vh = innerHeight; narrow = stageEl.parentElement!.clientWidth < 976; /* the stacked layout (see the container query below) */ stageTop = stageEl.getBoundingClientRect().top + scrollY;
    outH = outEl.offsetHeight + (parseFloat(getComputedStyle(stageEl).rowGap) || 0); measured = true;
  };
  $effect(() => { game; ready; tick().then(measure); });
  // Anything above the stage changing height (the header, wrapping controls, a late font) or the out row wrapping re-measures.
  $effect(() => {
    document.fonts?.ready.then(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    if (outEl) ro.observe(outEl);
    return () => ro.disconnect();
  });
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const CONFETTI = Array.from({ length: 28 }, (_, i) => ({ left: (i * 37) % 100, delay: (i % 7) * 0.12, dur: 1.6 + (i % 5) * 0.3, color: ['#ffe08a', '#ffd04d', '#fff6d0', '#c9952c'][i % 4] }));

  onMount(() => {
    if (custom) {
      // nothing here reads or writes the site's keys or /api/pick
      list = loadList();
      rules = loadCustomRules() ?? customDefaults(list.length);
      today = loadCustomToday(pick.today);
      if (enter && list.length === 0) listOpen = true;
      ready = true;
    } else if (!admin) {
      rules = untrack(() => sharedRules) ?? loadRules(false, null);
      today = loadToday(false, null, pick.today);
      profiles = loadProfiles(false, null, null);
      selected = untrack(() => (sharedRules ? '' : restoreSelected(loadSelected(false, null), profiles)));
      storedSel = selected;
      ready = true;
    }
    const hide = () => flushToday();
    const vis = () => document.visibilityState === 'hidden' && flushToday();
    addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', vis);
    return () => { clearTimeout(showTimer); removeEventListener('pagehide', hide); document.removeEventListener('visibilitychange', vis); };
  });

  // Arriving with `select=<profile>` (a copy's Open): the Rules panel opens on that profile, then the param is dropped.
  $effect(() => {
    if (!select || !ready || custom) return;
    untrack(() => {
      if (profiles[select]) { panelOpen = true; pickProfile(select); }
      onselected();
    });
  });

  // Coming back: the URL's game wins; with none, today's last game returns. After that the URL drives `today.game`.
  $effect(() => {
    if (!ready) return;
    const g = game;
    untrack(() => {
      if (!restored) {
        restored = true;
        if (!urlGame && today.game === 'wheel') return void tick().then(() => ongame('wheel'));
      }
      if (today.game !== g) today.game = g;
    });
  });
  onDestroy(flushToday);

  // Use my rules (the shared ones dropped from the URL): back to the saved own rules.
  // Another shared profile (a link followed in the app) re-seeds with its rules. Leaving by picking or saving a profile keeps what the user just set.
  let wasKey = untrack(() => sharedKey);
  let leftShared = false;
  $effect(() => {
    const key = sharedKey;
    if (!ready || key === wasKey) return;
    wasKey = key;
    untrack(() => {
      if (leftShared) { leftShared = false; return; }
      rules = sharedRules ?? ownRules(); selected = sharedRules ? '' : restoreSelected(loadSelected(admin, pick.selectedProfile), profiles); rev++; today = { ...today, board: null };
    });
  });
  // A profile picked, saved or reset to defaults while shared rules are in play ends shared mode (the note goes), keeping the new rules.
  let leaving = false; // a profile pick or Reset to defaults is under way: it ends shared mode once its rules apply (not on a cancelled dialog)
  const leaveShared = () => { if (!shared) return; if (sharedKey) leftShared = true; onunshare(); };
  // Remember the selection (never while shared rules are in play: they must not overwrite the stored one; leaving shared mode writes it).
  $effect(() => {
    const sel = selected;
    if (!ready || sharedKey) return;
    untrack(() => { if (sel !== storedSel) { storedSel = sel; saveSelected(admin, sel, home).catch(() => {}); } });
  });
  const visitorCode = (name: string) => { const code = encodeRulesLink(name, profiles[name]); return code ? { rulesCode: code } : { defaultRules: true }; }; // too many picks for a link: the defaults
  // Share carries the loaded profile (its saved version), else the default rules; visitors have no saved profiles of the owner's.
  $effect(() => {
    shareRules = !ready || custom ? undefined
      : shared && 'rules' in shared ? (shared.code ? { rulesCode: shared.code } : { profile: shared.name })
      : shared && 'defaults' in shared ? { defaultRules: true }
      : selected && profiles[selected] ? (admin ? { profile: selected } : visitorCode(selected)) // the saved profile either way; a visitor's is only theirs, so the link carries its rules
      : { defaultRules: true };
  });

  // Save only real changes (not the state just loaded).
  let saved = '';
  $effect(() => {
    if (!ready) return;
    const snap = $state.snapshot(today);
    const json = JSON.stringify({ ...snap, board: null }); // the board snapshot alone is not a change worth a write
    if (saved === '') return void (saved = json);
    if (json !== saved) { saved = json; if (custom) saveCustomToday(snap); else saveToday(admin, snap, home); }
  });

  const out = $derived(new Set(today.out));
  const inPlay = $derived(custom ? customRules(rules) : rules); // custom coffees have no categories or decaf
  const pool = $derived(resolveCrits(coffees, inPlay, out));
  const successC = $derived(pool.success);
  const failC = $derived(pool.fail);
  const slices = $derived(wheelSlices(pool.pool, successC.length > 0, failC.length > 0));
  const empty = $derived(slices.length === 0);
  const eligible = $derived.by(() => {
    const all = buildPool(coffees, { ...inPlay, over20: 'first20' }, out);
    return [...all.pool, ...all.sittingOut];
  });
  const computeBoard = (): Slot[] => fillBoard(pool.pool, rules, successC.length > 0, failC.length > 0, `${today.date}:${today.out.join(',')}`);
  // A stored board holds only while it still matches a fresh deal (a coffee archived or opened mid-day invalidates it).
  const fresh = $derived(computeBoard());
  const board = $derived(today.board && boardMatches(today.board, fresh) ? today.board : fresh);
  // Snapshot the board so Shuffle and Random look the same after leaving and coming back.
  $effect(() => {
    if (ready && board !== untrack(() => today.board)) today.board = board;
  });

  // A shared result is view-only and kept apart from `today` (nothing of it is saved); it shows until Back to my board or the visitor plays.
  let viewing = $state<PickResult | null>(null);
  let replaying: PickResult | null = null; // the shared result while its die or wheel is still moving
  let viewCoffee = $state<PickCoffee | null>(null); // a shared custom coffee that is not on this visitor's list: built from its name
  const result = $derived(viewing ?? today.result);
  const resultCoffee = $derived(result ? (byId.get(result.coffeeId) ?? (viewing ? viewCoffee : null) ?? undefined) : undefined);
  const inList = $derived(!!result && byId.has(result.coffeeId)); // a shared name off the visitor's list has no place in it, no numbers of its own and no out count
  // custom mode: the card's sub line (where the result sits in the visitor's list)
  const listPlace = $derived(custom ? (inList ? `Your list · #${coffees.findIndex((c) => c.id === result?.coffeeId) + 1} of ${coffees.length}` : 'Coffee shared by another user') : undefined);
  // The link that replays the result: the coffee (a site one by id, a custom one by name), as a crit when it was one, and a d20's face.
  const sharePath = $derived(result && resultCoffee ? pathFor(game, linkFor(game, result, custom, resultCoffee.name)) : undefined);
  const leaveRoll = () => { viewing = null; viewCoffee = null; if (link) onleaveroll(); };
  // custom mode: the card's detail, from today's game (a custom coffee has no coffee page data)
  const customStats = $derived.by(() => {
    if (!custom || !result || !inList) return [];
    const nums = board.flatMap((s) => (s.kind === 'coffee' && s.coffeeId === result.coffeeId ? [s.n] : []));
    return [
      ...(game === 'd20' ? [{ label: 'D20 numbers', text: nums.length ? nums.join(', ') : 'None' }] : []),
      { label: 'Out today', text: `${today.out.length} of ${coffees.length}` }
    ];
  });
  const outRow = $derived(today.out.flatMap((id) => byId.get(id) ?? []));
  // The out-for-today badge's tip: who it is, a detail line as on the /coffees card, and why it is out.
  const outTip = (c: PickCoffee) => ({
    title: c.name,
    lines: [c.roaster, [c.origin ? originWithFlag(c.origin) : null, c.processing].filter(Boolean).join(' · '), today.brewed.includes(c.id) ? 'Brewed today' : 'Discarded today'].filter(Boolean)
  });
  // Save is for a loaded profile whose rules have changed since.
  const canSave = $derived(!!selected && !!profiles[selected] && rulesDiffer(profiles[selected], rules));
  const TAU = Math.PI * 2;
  const critFor = (n: number) => {
    const shared = replaying ?? viewing; // a shared roll's lens follows the link's crit, not this board's face
    if (shared?.n === n) return shared.via === 'normal' ? null : shared.via;
    const k = board[n - 1]?.kind;
    return k === 'success' || k === 'fail' ? k : null;
  };
  // Not while the Rules modal is open: one Escape then closes only the top layer.
  const overlay = $derived(shown && !!result && !panelOpen);
  const inlineCard = $derived(!(landing || overlay)); // the card waits for the pop-up and returns when it closes
  // The highlighted row must still match the board (it is redrawn when a coffee goes out or the rules change).
  const rolledN = $derived.by(() => {
    const n = game === 'd20' ? result?.n : undefined;
    const s = n ? board[n - 1] : undefined;
    if (!n || !result || !s) return null;
    return s.kind === 'coffee' ? (result.via === 'normal' && s.coffeeId === result.coffeeId ? n : null) : s.kind === result.via ? n : null;
  });
  const dismissOverlay = () => { shown = false; };
  // Escape closes the pop-up; Tab and Shift+Tab stay inside it while it is open (aria-modal).
  function onKey(e: KeyboardEvent) {
    if (!overlay || dlg?.open || listOpen) return;
    if (e.key === 'Escape') return dismissOverlay();
    if (e.key !== 'Tab' || !modalEl) return;
    const els = [...modalEl.querySelectorAll<HTMLElement>('button:not([disabled])')];
    const [first, last] = [els[0], els[els.length - 1]];
    if (!first || !last) { e.preventDefault(); modalEl.focus(); return; } // every button disabled (busy): focus stays on the dialog itself
    if (!modalEl.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  // Focus: the overlay's Close button on open, the control that was focused before on close.
  let overlayWas = false;
  $effect(() => {
    if (overlay) {
      overlayWas = true;
      prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      tick().then(() => modalEl?.querySelector<HTMLButtonElement>('[data-close]')?.focus());
    } else if (overlayWas) {
      overlayWas = false;
      if (prevFocus?.isConnected) prevFocus.focus();
    }
  });

  const any = <T,>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];
  // Clearing first makes a repeated message ("Roll again" twice) announce again.
  async function say(text: string) {
    announce = '';
    await tick();
    announce = text;
  }
  function land(r: PickResult) {
    busy = false;
    if (replaying) { replaying = null; replayN = undefined; viewing = r; } else today.result = r;
    shown = false;
    landing = true;
    clearTimeout(showTimer);
    showTimer = setTimeout(() => { landing = false; shown = true; }, reduced() ? 0 : 1500);
    say(`Picked ${(byId.get(r.coffeeId) ?? viewCoffee)?.name ?? ''}`);
  }
  function again() {
    busy = false;
    rollAgain = true;
    say('Roll again');
  }

  function spin() {
    if (busy || empty || !wheel) return;
    leaveRoll();
    rollAgain = false;
    busy = true;
    shown = false;
    landing = false;
    clearTimeout(showTimer);
    wheel.spinTo(sliceAt(slices, Math.random() * TAU));
  }
  function wheelResult(s: WheelSlice, angle: number) {
    if (replaying) return land(replaying); // view-only: the wheel's angle is not saved
    today.wheelAngle = angle;
    if (s.kind === 'coffee') return land({ coffeeId: s.coffeeId!, via: 'normal' });
    const c = any(s.kind === 'success' ? successC : failC);
    if (c) land({ coffeeId: c.id, via: s.kind });
    else busy = false;
  }
  function d20Result(n: number, pose: PickToday['d20Pose']) {
    if (replaying) return land(replaying); // view-only: the die's pose is not saved
    today.d20Pose = pose;
    const s = board[n - 1];
    const c = s?.kind === 'coffee' ? byId.get(s.coffeeId) : s?.kind === 'success' ? any(successC) : s?.kind === 'fail' ? any(failC) : undefined;
    if (!c || !s) return again();
    land({ coffeeId: c.id, via: s.kind === 'coffee' ? 'normal' : (s.kind as 'success' | 'fail'), n });
  }
  function startD20() {
    if (!replaying) leaveRoll(); // the visitor's own roll (or typed number); the replay's throw keeps the shared result
    rollAgain = false;
    busy = true;
    shown = false;
    landing = false;
    clearTimeout(showTimer);
  }

  // A share link's result: once the board and the die or wheel are ready, throw it (the D20 as if typed into "Someone rolled for me"). One that does not fit this board is dropped.
  let replayed = false;
  let replayN = $state<number>();
  $effect(() => {
    if (!ready || !link || replayed || (game === 'wheel' && !wheel)) return;
    replayed = true;
    untrack(() => {
      const { roll, c, name, crit } = link; // a custom list's ids are its own: it shares names, a site list ids
      const hit = resolveShared(game, custom ? { roll, name, crit } : { roll, c, crit }, { board, slices, byId, success: successC, fail: failC });
      if (!hit) return onleaveroll();
      if (custom && name && !byId.has(hit.result.coffeeId)) viewCoffee = customCoffees([name])[0];
      replaying = hit.result;
      if (game === 'd20') replayN = roll; // the die throws even with nothing on this board (a custom link opened without the list)
      else if (hit.slice === null) land(hit.result); // not on this wheel: no spin, straight to the result
      else { busy = true; wheel!.spinTo(slices[hit.slice]); }
    });
  });

  function setGame(g: Game) {
    if (g === game) return;
    leaveRoll();
    busy = false;
    rollAgain = false;
    today.game = g;
    ongame(g);
  }

  function saveNames(names: string[], cut: boolean) {
    list = names;
    saveList(names);
    if (!loadCustomRules()) rules = customDefaults(names.length); // rules never set: the defaults follow the list's size
    showToast(`Saved ${names.length} ${names.length === 1 ? 'coffee' : 'coffees'}.${cut ? ' (first 100 kept)' : ''}`);
  }

  function brew() {
    if (!resultCoffee) return;
    today = markBrewed(today, resultCoffee.id, rules);
    saveToday(admin, $state.snapshot(today), home);
    flushToday();
    goto(`${home}/coffees/${resultCoffee.slug}/brew`);
  }
  const doDiscard = () => resultCoffee && (today = discard(today, resultCoffee.id));
  const openPage = () => resultCoffee && goto(`${home}/coffees/${resultCoffee.slug}`);

  function apply(next: PickRules, reset: boolean) {
    if (leaving) { leaving = false; leaveShared(); }
    rules = next;
    today = reset ? resetDay(today) : { ...today, board: null };
    if (custom) saveCustomRules(next);
    else if (!sharedRules || leftShared) saveRules(admin, 'pick.rules.last', next, home).catch(() => {});
  }
  function edit(next: PickRules) {
    if (!rulesDiffer(rules, next)) { if (leaving) { leaving = false; leaveShared(); } return; }
    if (today.out.length === 0) return apply(next, false);
    pendingRules = next;
    chosen = false;
    dlg.showModal();
  }
  function choose(reset: boolean) {
    const next = pendingRules;
    chosen = true;
    dlg.close();
    if (next) apply(next, reset);
  }
  function onDialogClose() {
    pendingRules = null;
    if (!chosen) { leaving = false; rev++; selected = selBefore; } // Cancel or Escape: the controls go back to the unchanged rules
  }
  function pickProfile(name: string) {
    if (!name) { selected = ''; return; } // the placeholder: no profile, Save off
    if (!profiles[name]) return;
    selBefore = selected;
    selected = name;
    leaving = true;
    edit(profiles[name]);
  }
  // Write the whole map; the local copy changes only when the save went through.
  async function storeProfiles(next: Profiles, msg: string, sel = selected): Promise<boolean> {
    try {
      await saveProfiles(admin, next, home);
      profiles = next;
      selected = sel;
      if (sel) leaveShared();
      showToast(msg);
      return true;
    } catch {
      showToast("Couldn't save.");
      return false;
    }
  }
  // Back to the selected profile's saved rules (re-picking it fires no change event).
  function revertProfile() {
    if (!selected || !profiles[selected]) return;
    selBefore = selected;
    edit(profiles[selected]);
  }
  function resetRules() {
    selBefore = selected;
    selected = '';
    leaving = true;
    edit(custom ? customDefaults(coffees.length) : DEFAULT_RULES);
  }
  const saveProfile = () => selected ? storeProfiles({ ...profiles, [selected]: $state.snapshot(rules) }, `Saved "${selected}".`) : Promise.resolve(false);
  function saveProfileAs(raw: string): Promise<boolean> {
    const n = cleanName(raw);
    return n ? storeProfiles({ ...profiles, [n]: $state.snapshot(rules) }, `Saved "${n}".`, n) : Promise.resolve(false);
  }
  function deleteProfile(): Promise<boolean> {
    const { [selected]: gone, ...rest } = profiles;
    return gone ? storeProfiles(rest, `Deleted "${selected}".`, '') : Promise.resolve(false);
  }
</script>

<svelte:window onresize={measure} onkeydown={onKey} />

{#if ready}
  <div class="search-row game-row">
    <div class="form-field group-field">
      <span>Game</span>
      <div class="tab-group" role="group" aria-label="Game">
        <button type="button" aria-pressed={game === 'd20'} onclick={() => setGame('d20')}>D20</button>
        <button type="button" aria-pressed={game === 'wheel'} onclick={() => setGame('wheel')}>Wheel</button>
      </div>
    </div>
    {#key rev}
    <PickRulesPanel {custom} {rules} {coffees} {eligible} names={Object.keys(profiles).sort((a, b) => a.localeCompare(b))} {selected} sourceName={shared && 'rules' in shared ? shared.name : selected} {canSave} open={panelOpen} locked={busy}
      ontoggle={(o) => (panelOpen = o)} onchange={edit} onpick={pickProfile} onsave={saveProfile} onsaveas={saveProfileAs} ondelete={deleteProfile} onreset={resetRules} onrevert={revertProfile} />
    {/key}
    {#if custom}
      <p class="shared-note plain" role="status">Playing with your custom coffees and their own rules.</p>
    {:else if shared}
      <p class="shared-note" role="status">
        <span>{#if 'missing' in shared}That rules profile wasn't found.{:else if 'unreadable' in shared}That rules link couldn't be read.{:else if 'defaults' in shared}Playing with the default rules.{:else}Playing with the “{shared.name}” rules.{/if}</span>
        <button type="button" class="button button-secondary" onclick={onunshare}>{'missing' in shared || 'unreadable' in shared ? 'Dismiss' : 'Use my rules'}</button>
      </p>
    {/if}
  </div>

  <div class="stage-box"><div class="stage" class:d20={game === 'd20'} bind:this={stageEl}>
    <section class="game" aria-label={game === 'd20' ? 'D20' : 'Wheel'}>
      {#if game === 'wheel'}
        <div class="wheel-wrap" style:--wheel-max={measured ? `${wheelMax}px` : undefined}>
          <PickWheel bind:this={wheel} {slices} {names} angle={today.wheelAngle} disabled={empty} onspin={spin} onresult={wheelResult} />
        </div>
      {:else}
        <PickD20 pose={today.d20Pose} replay={replayN} disabled={empty && !replayN} onresult={d20Result} {critFor} onstart={startD20} onfail={() => (busy = false)} />
      {/if}
      {#if empty}<p class="text-muted">No coffees in play. Change the rules or reset today.</p>{/if}
      {#if rollAgain}<p class="roll-again" role="status">That number is crossed out today. Roll again.</p>{/if}
    </section>

    <div class="side">
      {#if inlineCard}
        <!-- Share (top right of the card, as in the pop-up): the link that replays this result; disabled with none (a wheel result put out for today) -->
        {#if result && resultCoffee}<div class="last"><h3>{game === 'd20' ? 'Your last roll' : 'Your last spin'}{#if game === 'd20' && result.n}{' · '}<b class="n">{result.n}</b>{/if}{#if result.via !== 'normal'}{' '}<span class="crit-tag {result.via}">{result.via === 'success' ? 'Crit success' : 'Crit fail'}</span>{/if}</h3></div>{/if}
        <div class="result card" class:empty={!(result && resultCoffee)}>
        {#if result && resultCoffee}
          <span class="card-share"><ShareButton path={sharePath} disabled={!sharePath} /></span>
          <PickCard custom={listPlace} {customStats} wide coffee={resultCoffee} {result} out={out.has(resultCoffee.id)} brewed={today.brewed.includes(resultCoffee.id)} {busy}
            onbrew={brew} ondiscard={doDiscard} onopen={openPage} onback={viewing ? leaveRoll : undefined} />
        {:else}
          <p class="text-muted">{game === 'd20' ? 'Roll the die to pick a coffee.' : 'Spin the wheel to pick a coffee.'}</p>
        {/if}
        </div>
      {/if}
    </div>

    <!-- after the card in the DOM and on screen when stacked; beside, the grid puts it directly below the game -->
    <div class="out-row" bind:this={outEl}>
      <span class="label">Out for today:</span>
      {#each outRow as c (c.id)}<span class="badge badge-neutral" tabindex="0" role="note" use:labelTip={outTip(c)}><s>{c.name}</s></span>{:else}<span class="text-muted">nothing yet</span>{/each}
      <button type="button" class="button button-secondary" disabled={today.out.length === 0 && today.brewed.length === 0} onclick={() => (today = resetDay(today))}>Reset today</button>
      <button type="button" class="button button-secondary" aria-pressed={custom} onclick={() => oncustom(!custom)}>Use custom coffees</button>
      {#if custom}<button type="button" class="button button-secondary" onclick={() => (listOpen = true)}>Enter coffees</button>{/if}
    </div>
  </div></div>
  {#if game === 'd20'}<PickBoard {custom} {board} {byId} success={successC} fail={failC} rolled={rolledN} />{/if}


  {#if overlay && result && resultCoffee}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (Escape is handled on the window) -->
    <div class="modal-backdrop" onclick={(e) => e.target === e.currentTarget && dismissOverlay()}>
      {#if result.via !== 'normal'}
        <div class="fx {result.via}" aria-hidden="true">
          {#if result.via === 'success'}{#each CONFETTI as c, i (i)}<i style:left="{c.left}%" style:animation-delay="{c.delay}s" style:animation-duration="{c.dur}s" style:background={c.color}></i>{/each}{/if}
        </div>
      {/if}
      <div class="modal pick-modal {result.via}" class:horizontal={!narrow} role="dialog" aria-modal="true" aria-label="Pick result" tabindex="-1" bind:this={modalEl}>
        {#if game === 'wheel' || result.n}
          <p class="rolled {result.via}" class:spun={game === 'wheel'} aria-live="polite">{game === 'd20' ? 'You rolled' : 'You spun'}{#if game === 'd20'}<b>{result.n}</b>{/if}{#if result.via !== 'normal'}<span class="crit-word">{result.via === 'success' ? 'Crit success' : 'Crit fail'}</span>{/if}<span class="banner-share"><ShareButton path={sharePath} disabled={!sharePath} /></span></p>
        {/if}
        <PickCard custom={listPlace} {customStats} wide={!narrow} coffee={resultCoffee} {result} out={out.has(resultCoffee.id)} brewed={today.brewed.includes(resultCoffee.id)} {busy}
          onbrew={brew} ondiscard={doDiscard} onopen={openPage} onclose={dismissOverlay} onback={viewing ? () => { shown = false; leaveRoll(); } : undefined} />
      </div>
    </div>
  {/if}

  {#if listOpen}<CustomList names={list} onsave={saveNames} onclose={() => (listOpen = false)} />{/if}

  <div class="sr-only" aria-live="polite">{announce}</div>

  <dialog class="rules-dialog" aria-labelledby="pick-dlg-title" bind:this={dlg} onclose={onDialogClose}>
    <h2 id="pick-dlg-title">Change the rules</h2>
    <p>Something is already out for today.</p>
    <div class="dlg-buttons">
      <button type="button" class="button" onclick={() => choose(true)}>Reset today and use the new rules</button>
      <button type="button" class="button button-secondary" onclick={() => choose(false)}>Keep today's out list with the new rules</button>
      <button type="button" class="button button-secondary" onclick={() => dlg.close()}>Cancel</button>
    </div>
  </dialog>
{/if}

<style>
  /* one column in DOM and visual order: the game, the card, then Out for today, all left-aligned; the card is as tall as
     the D20 tray (--pick-h: PickD20's 360px stage) */
  .stage { --pick-h: 360px; margin: 0; max-width: 674px; display: grid; gap: 1.25rem var(--space-6); align-items: start; }
  .game { min-width: 0; max-width: 620px; display: flex; flex-direction: column; }
  .out-row { max-width: 620px; }
  .side { position: relative; display: flex; flex-direction: column; min-width: 0; }
  .last { display: flex; align-items: last baseline; justify-content: space-between; gap: var(--space-2); margin: 0 0 var(--space-1); } /* stacked: in the flow above the card; the heading sits at the row's foot, close to the card */
  .last h3 { margin: 0; font-size: 1rem; line-height: 1.25; }
  .result { position: relative; }
  .card-share { position: absolute; top: var(--space-2); right: var(--space-2); z-index: 1; }
  /* the vertical card (its thumbnail on top): a strip above it holds Share; the horizontal one keeps the head clear of it */
  @container card (max-width: 539px) { .result :global(.pick-card) { margin-top: 2.25rem; } }
  @container card (min-width: 540px) { .result :global(.head) { padding-right: 6.5rem; } }
  .last .n { font-size: 1.25rem; color: var(--color-accent); }
  .crit-tag { font-size: 0.8rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; }
  .crit-tag.success { color: var(--color-warm); }
  .crit-tag.fail { color: var(--color-urgent); }
  /* Share sits in the pop-up banner's top-right corner (inside its padding), out of the text's flow; the wheel's banner is as tall as the button */
  .banner-share { position: absolute; top: var(--space-1); right: var(--space-1); text-transform: none; letter-spacing: 0; font-weight: 400; font-family: var(--font-sans); font-size: 0.875rem; }
  .banner-share :global(.share-button) { padding-inline: 0.5rem; gap: var(--space-1); }
  .rolled.spun { min-height: calc(2.75rem + var(--space-2)); display: flex; flex-direction: column; justify-content: center; }
  .rolled.success .banner-share :global(.share-button) { color: #ffe08a; }
  .rolled.success .banner-share :global(.share-button:hover:not(:disabled)) { background: rgba(255, 224, 138, 0.2); }
  .rolled.fail .banner-share :global(.share-button) { color: #f3b4b4; }
  .rolled.fail .banner-share :global(.share-button:hover:not(:disabled)) { background: rgba(243, 180, 180, 0.2); }
  .wheel-wrap { width: 100%; --wheel-size: var(--wheel-max, clamp(320px, 100vh - 400px, 460px)); } /* ponytail: the CSS estimate (stage top about 310px + the out row) until measured */
  .result { display: flex; align-self: start; width: 100%; max-width: 674px; } /* .card sizes by its container, so the width is explicit */
  @media (max-width: 720px) { .result { max-width: 480px; } } /* the vertical card: the /coffees card's width on a phone (its thumbnail the full content width) */
  .result:hover { box-shadow: var(--shadow); transform: none; } /* not clickable: no .card hover lift */
  @media (max-width: 640px) { .result.empty { display: none; } } /* no placeholder on a phone (and no flash before the script runs) */
  /* the result pop-up (every width) hugs its card: little padding around it */
  .pick-modal { position: relative; width: auto; max-width: 100%; padding: var(--space-3); }
  .pick-modal :global(.pick-card) { margin: 0 auto; }
  /* where the inline card is horizontal (beside layout, see `narrow`) the pop-up shows that card too: a `card` container for its own query, wide enough for the 4 buttons */
  .pick-modal.horizontal { container: card / inline-size; width: 760px; max-width: calc(100vw - 2 * var(--space-4)); }
  /* the pop-up has no tray height to match: the card is as tall as its content (the pop-up's padding below the buttons, as beside them)
     and the thumbnail runs from the card's top to the buttons' bottom */
  .pick-modal.horizontal :global(.pick-card.wide:not(.noimg)) { height: auto; }
  .pick-modal.horizontal :global(.pick-card.wide .card-thumb) { aspect-ratio: auto; height: 100%; min-height: calc(var(--pick-h, 360px) - 2 * var(--space-4) - 2px); contain: size; } /* never under square; contain: a portrait label never sets the height (the detail does) */
  .rolled { position: relative; margin: 0 0 var(--space-2); text-align: center; font-family: var(--font-display); font-size: 1rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: var(--color-text-muted); }
  .rolled b { display: block; font-size: 3.5rem; line-height: 1; letter-spacing: 0; color: var(--color-accent); }
  /* a crit: a dark panel (the same dark in both themes, like the D20 tray, so the colours keep their contrast) with its glow; a normal roll stays plain */
  .crit-word { display: block; margin-top: var(--space-1); font-size: 0.85rem; }
  .rolled.success, .rolled.fail { position: relative; overflow: hidden; padding: var(--space-3) var(--space-2); border-radius: var(--radius); }
  .rolled.success { color: #ffe08a; background: radial-gradient(ellipse 70% 80% at 50% 62%, rgba(255, 208, 77, 0.55), transparent 70%), #2a1d05; box-shadow: 0 0 22px rgba(255, 208, 77, 0.45); }
  .rolled.success b { color: transparent; background: linear-gradient(100deg, #b8860b 0%, #ffe08a 35%, #fff6d0 50%, #ffd04d 65%, #b8860b 100%) 40% 0 / 250% 100%; -webkit-background-clip: text; background-clip: text; filter: drop-shadow(0 0 8px rgba(255, 208, 77, 0.7)); animation: shimmer 2.4s linear infinite; }
  @media (forced-colors: active) { .rolled.success b { color: CanvasText; background: none; filter: none; } .rolled.fail b { color: CanvasText; text-shadow: none; } } /* the gold is a background clip: system colours instead */
  .rolled.success::before, .rolled.success::after { content: '\2726'; content: '\2726' / ''; position: absolute; color: #fff6d0; text-shadow: 0 0 6px #ffd04d; animation: twinkle 1.6s ease-in-out infinite; }
  .rolled.success::before { top: 22%; left: 20%; font-size: 1.1rem; }
  .rolled.success::after { bottom: 12%; right: 18%; font-size: 0.8rem; animation-delay: 0.8s; }
  .rolled.fail { color: #f3b4b4; background: radial-gradient(ellipse 70% 80% at 50% 62%, rgba(208, 28, 28, 0.5), transparent 70%), #150303; box-shadow: inset 0 0 28px rgba(0, 0, 0, 0.85), 0 0 18px rgba(122, 10, 10, 0.6); animation: shake 0.5s 1; }
  .rolled.fail b { color: #ff5a4a; text-shadow: 0 0 14px rgba(208, 28, 28, 0.9); animation: ember 3s ease-in-out infinite; }
  @media (max-width: 640px) { .rolled, .rolled.success, .rolled.fail { padding-right: 5.25rem; } .banner-share :global(.share-button) { padding-inline: 0.4rem; } } /* the narrow pop-up: the full-size label sits left of Share rather than shrinking */
  @keyframes shimmer { to { background-position: -160% 0; } }
  @keyframes twinkle { 0%, 100% { opacity: 0.15; transform: scale(0.7); } 50% { opacity: 1; transform: scale(1.15); } }
  @keyframes ember { 50% { text-shadow: 0 0 26px rgba(208, 28, 28, 1); opacity: 0.82; } }
  @keyframes shake { 20% { transform: translateX(-5px); } 40% { transform: translateX(5px); } 60% { transform: translateX(-3px); } 80% { transform: translateX(3px); } }
  @media (prefers-reduced-motion: reduce) { .rolled, .rolled b, .rolled::before, .rolled::after { animation: none !important; } .rolled.success::before, .rolled.success::after { opacity: 1; } }
  .pick-modal.success { box-shadow: 0 0 0 3px #ffe08a, 0 0 32px #d4a73a; }
  .pick-modal.fail { box-shadow: 0 0 0 3px #d01c1c, 0 0 32px #7a0a0a; }
  .fx { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
  .fx.fail { background: radial-gradient(circle, transparent 30%, rgba(90, 0, 0, 0.85) 100%); animation: fade-in 0.6s; }
  .fx.success { background: radial-gradient(circle, rgba(255, 224, 138, 0.25), transparent 70%); }
  .fx i { position: absolute; top: -12px; width: 8px; height: 8px; border-radius: 2px; animation: fall linear 1 both; }
  @keyframes fall { to { transform: translateY(105vh) rotate(540deg); opacity: 0; } }
  @keyframes fade-in { from { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .fx i { display: none; } .fx.fail { animation: none; } }
  /* the same layout for both games: the card beside the game (with a real gutter) only where it gets the room for its horizontal form next
     to the game (976px of container); narrower, it goes under the game (PickCard's own container query picks the horizontal or vertical form) */
  .stage-box { container-type: inline-size; margin-bottom: var(--space-3); }
  @container (min-width: 976px) { /* 370 game + 16 gutter + 590 (the card: a 160px thumbnail, 16 gap and 380 of detail in a 556px container, plus padding and border; PickCard narrows the thumbnail to keep the detail's 380): beside always means horizontal; the game column takes up to 620. A 1280 window with the sidebar open (about 985px) gets it */
    .stage { max-width: none; gap: 1.25rem var(--space-4); grid-template-columns: minmax(370px, 620px) minmax(590px, 1fr); }
    .game, .out-row { grid-column: 1; }
    .game { grid-row: 1; }
    .out-row { grid-row: 2; }
    .side { grid-column: 2; grid-row: 1 / span 2; }
    .last { position: absolute; bottom: 100%; left: 0; right: 0; margin: 0 0 var(--space-1); } /* beside: in the space above the card (level with the Game row), the card stays level with the game */
    .result { max-width: none; }
  }
  .out-row { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; margin: 0; }
  .out-row .button[aria-pressed='true']:not(:hover) { /* hover keeps the site's hover look (its light text on this tint was unreadable) */ background: color-mix(in srgb, var(--color-accent) 18%, transparent); border-color: var(--color-accent); }
  .out-row .button { margin: 0; padding: 0.35rem 0.5rem; min-height: 36px; font-size: 0.85rem; }
  @media (max-width: 640px) { .out-row .button { min-height: 44px; } }
  .out-row .label { font-weight: 600; }
  .out-row .badge { white-space: normal; max-width: 100%; overflow-wrap: anywhere; }
  /* compact: the Game label beside its buttons, tight gaps, so Out for today stays on screen */
  .game-row .group-field { flex-direction: row; align-items: center; gap: var(--space-2); }
  .game-row { margin-bottom: var(--space-2); }
  /* the callout look (a tinted panel); the button sits right of the text and wraps below it on a narrow screen */
  .shared-note { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin: 0; padding: 0 0 0 var(--space-3); min-width: 0; border: 1px solid var(--color-warm); border-radius: var(--radius); background: color-mix(in srgb, var(--color-warm) 12%, transparent); }
  .shared-note.plain { padding: 0 var(--space-3); box-sizing: border-box; min-height: 36px; display: flex; align-items: center; } /* 36px like the Game row: the note adds no height to it */
  .shared-note .button { margin: 0; padding: 0 0.75rem; min-height: 36px; }
  @media (max-width: 640px) { .shared-note { flex: 1 1 100%; padding: 0 0 0 var(--space-3); } .shared-note .button { min-height: 44px; } }
  .rules-dialog { max-width: min(32rem, 100% - 2rem); border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface); color: inherit; padding: var(--space-4); }
  .rules-dialog h2 { padding: 0; border: 0; margin: 0 0 var(--space-2); } /* not the section heading's divider */
  .dlg-buttons { display: grid; gap: var(--space-2); }
  .dlg-buttons :global(.button) { min-height: 44px; }
</style>
