// The bag review page's rows: what is ticked, what each ticked row will do, and what is sent. Pure; the page holds the state.
import { classifyBags, needsDecision, type BagMatch, type MatchBag } from './bagMatch.ts';
import { roasterSpeller } from './roaster.ts';
import type { BagRow } from './server/bagBatch';
import type { Stage } from './server/bagCoffee';

export type ReviewRow = MatchBag & { origin: string | null; stage: Stage; reviewed: boolean };
// `match`: the row's match when the choice was last reconciled, to see when new data changes it.
export type RowChoice = { ticked: boolean; stage: Stage; coffeeId: number | null; roaster: string; gift: boolean; match: BagMatch };
export type Choices = Map<string, RowChoice>;
type Matches = ReturnType<typeof classifyBags>;

export function initialChoices(bags: ReviewRow[], matches: Matches): Choices {
  return new Map(bags.map((b) => {
    const m = matches.get(b.id)!;
    return [b.id, {
      ticked: !b.reviewed && !needsDecision(m, b.roaster), stage: b.stage, coffeeId: m.kind === 'link' ? m.coffeeId : null,
      roaster: '', gift: false, match: m
    }];
  }));
}

// After the page data reloads: the person's choices stay, bags new to the list get their initial one.
// A row is unticked when its link is gone; reconcile handles a changed match.
// `old` may hold rows no longer listed, so one that comes back (Dismiss, then Undo) is as it was.
// `linkable`: the coffees that can still take a bag.
export function keepChoices(bags: ReviewRow[], matches: Matches, old: Choices, linkable: Set<number>): Choices {
  const next = initialChoices(bags, matches);
  for (const id of next.keys()) {
    const had = old.get(id);
    if (had) next.set(id, had.coffeeId === null || linkable.has(had.coffeeId) ? had : { ...had, coffeeId: null, ticked: false });
  }
  return reconcile(bags, matches, next);
}

// The rows whose match changed since their choice was made (new data, or a typed roaster). A Create row that gets a
// suggestion moves to it, unticked, so it can't make a duplicate; a match that now needs a decision unticks its row,
// unless the person linked it by hand.
export function reconcile(bags: ReviewRow[], matches: Matches, choices: Choices): Choices {
  const next = new Map(choices);
  for (const b of bags) {
    const had = next.get(b.id);
    const match = matches.get(b.id)!;
    if (!had || JSON.stringify(had.match) === JSON.stringify(match)) continue;
    const suggestion = match.kind === 'link' ? match.coffeeId : null;
    const before = had.match.kind === 'link' ? had.match.coffeeId : null;
    const byHand = had.coffeeId !== null && had.coffeeId !== before;
    next.set(b.id, had.coffeeId === null && suggestion !== null && suggestion !== before
      ? { ...had, match, coffeeId: suggestion, ticked: false }
      : { ...had, match, ticked: had.ticked && (byHand || !needsDecision(match, b.roaster)) });
  }
  return next;
}

// Select all / Deselect all over the rows a search shows. Rows that need a decision are left for the person.
export function selectAll(bags: ReviewRow[], matches: Matches, choices: Choices, visible: Set<string>, on: boolean): { choices: Choices; skipped: number } {
  const next = new Map(choices);
  let skipped = 0;
  for (const b of bags) {
    const c = next.get(b.id)!;
    if (!visible.has(b.id) || c.ticked === on) continue;
    if (on && needsDecision(matches.get(b.id)!, b.roaster)) skipped++;
    else next.set(b.id, { ...c, ticked: on });
  }
  return { choices: next, skipped };
}

// Ticked rows that link to the same coffee.
export function conflicts(choices: Choices): Set<string> {
  const byCoffee = Map.groupBy([...choices].filter(([, c]) => c.ticked && c.coffeeId !== null), ([, c]) => c.coffeeId);
  return new Set([...byCoffee.values()].filter((rows) => rows.length > 1).flatMap((rows) => rows.map(([id]) => id)));
}

// Ticked rows that would create a coffee with no roaster.
export const missingRoaster = (bags: ReviewRow[], choices: Choices): Set<string> =>
  new Set(bags.filter((b) => !b.roaster && choices.get(b.id)?.ticked && choices.get(b.id)!.coffeeId === null).map((b) => b.id));

// The bags with their typed roasters filled in, under the spelling the server will store (site coffees first, then the list, oldest first).
export function withRoasters<T extends ReviewRow>(bags: T[], typed: Map<string, string>, known: string[]): T[] {
  if (!typed.size) return bags;
  const spell = roasterSpeller([...known, ...bags.flatMap((b) => (b.roaster ? [b.roaster] : [])).reverse()]);
  return bags.map((b) => {
    const t = b.roaster ? '' : typed.get(b.id)?.trim();
    return t ? { ...b, roaster: spell(t) } : b;
  });
}

// A row's choice once its roaster is typed: matched again, and ticked unless that needs a decision
// or the suggested coffee is already another ticked row's. A coffee linked by hand stays.
export function roasterChoice(bag: ReviewRow, text: string, match: BagMatch, choices: Choices): RowChoice {
  const had = choices.get(bag.id)!;
  const suggestedBefore = had.match.kind === 'link' ? had.match.coffeeId : null;
  if (had.coffeeId !== null && had.coffeeId !== suggestedBefore) return { ...had, roaster: text, match };
  const coffeeId = match.kind === 'link' ? match.coffeeId : null;
  const taken = coffeeId !== null && [...choices].some(([id, c]) => id !== bag.id && c.ticked && c.coffeeId === coffeeId);
  return { ...had, roaster: text, match, coffeeId, ticked: !needsDecision(match, bag.roaster) && !taken };
}

// Oldest first, as automatic mode creates them (the list is newest first).
export function toRows(choices: Choices): BagRow[] {
  return [...choices].reverse().flatMap<BagRow>(([bagId, c]) => {
    if (!c.ticked) return [];
    if (c.coffeeId !== null) return [{ bagId, coffeeId: c.coffeeId }];
    const roaster = c.roaster.trim();
    return [{ bagId, stage: c.stage, ...(roaster ? { roaster } : {}), ...(c.gift ? { gift: true } : {}) }];
  });
}

const count = (n: number) => `${n} ${n === 1 ? 'coffee' : 'coffees'}`;

export function submitLabel(choices: Choices): string {
  const ticked = [...choices.values()].filter((c) => c.ticked);
  const links = ticked.filter((c) => c.coffeeId !== null).length;
  const creates = ticked.length - links;
  if (!links) return creates ? `Create ${count(creates)}` : 'Create coffees';
  return creates ? `Create ${count(creates)}, link ${links}` : `Link ${count(links)}`;
}

export function createdText(created: number, linked: number): string {
  if (!created) return `${count(linked)} linked`;
  return `${count(created)} created${linked ? `, ${linked} linked` : ''}`;
}

// The "Last created:" line.
export const lastBatchText = (created: number, linked: number): string =>
  created ? `${count(created)}${linked ? `, ${linked} linked` : ''}` : `${count(linked)} linked`;

export const keptText = (out: { removed: number; unlinked: number; kept: number }): string | null =>
  out.kept ? `${out.removed} removed, ${out.kept} kept because you changed them.` : null;

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const matchesSearch = (bag: ReviewRow, q: string): boolean =>
  plain([bag.name, bag.roaster, bag.origin].filter(Boolean).join('\n')).includes(plain(q.trim()));
