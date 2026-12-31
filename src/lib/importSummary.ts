import type { ImportChanges } from './server/beanconqueror';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// Short lines for the Account page after a Bean Conqueror upload; zero parts are left out.
// `auto`: bqUpload's result when it also created coffees; its counts replace the "not tracked yet" line, which was
// counted before they were created. `waiting` comes apart from the lines so a result can link it to the review page.
export function importSummary(
  c: ImportChanges, auto?: { batchId: number | null; created: number; waiting: number } | null
): { headline: string | null; lines: string[]; waiting: string | null } {
  const lines: string[] = [];
  for (const [key, one] of [['brews', 'brew'], ['beans', 'bean'], ['waters', 'water']] as const) {
    const { new: n, updated: u } = c[key];
    const parts = [n && `${n} new ${n === 1 ? one : one + 's'}`, u && `${u}${n ? '' : ' ' + (u === 1 ? one : one + 's')} updated`].filter(Boolean);
    if (parts.length) lines.push(parts.join(', '));
  }
  if (c.autoLinked) lines.push(`${plural(c.autoLinked, 'bean')} linked to ${c.autoLinked === 1 ? 'its coffee' : 'their coffees'}`);
  const changed = lines.length > 0 || c.untracked.added > 0;
  if (auto) {
    if (auto.created) lines.push(`${plural(auto.created, 'coffee')} created`);
  } else if (c.untracked.total) {
    lines.push(`${plural(c.untracked.total, 'bean')} not tracked yet${c.untracked.added ? ` (${c.untracked.added} new)` : ''}`);
  }
  // A re-upload still reports the standing untracked count, after "Nothing changed."
  const waiting = auto?.waiting ? `${auto.waiting} waiting for review` : null;
  return { headline: changed ? null : 'Nothing changed.', lines, waiting };
}

// What happened to the zip an import read (server/keptExport.ts); nothing to say when it was kept.
export type KeptOutcome = 'kept' | 'older' | 'failed';
export const keptNote = (kept: KeptOutcome | undefined): string | null =>
  kept === 'older' ? 'This export is older than the one kept for Export to BQ, so the newer one stays.'
  : kept === 'failed' ? "Your brews are in, but this export couldn't be kept for Export to BQ. Import it again to use it there."
  : null;

// What an import added, in the labels above (rows it only updated are left out); empty when it added nothing.
export const importAdded = ({ beans, brews, waters }: ImportChanges): string[] => importSummary({
  beans: { new: beans.new, updated: 0 }, brews: { new: brews.new, updated: 0 }, waters: { new: waters.new, updated: 0 },
  autoLinked: 0, untracked: { total: 0, added: 0 }
}).lines;

// What undoing imports removed and kept (importBatches.ts undoImport, totalled).
export function undoLines(u: { beans: number; brews: number; coffees: number; keptBags: number; keptGear: number; removedGear: number }): string[] {
  const gone = [u.beans && plural(u.beans, 'bean'), u.brews && plural(u.brews, 'brew'), u.coffees && plural(u.coffees, 'coffee')].filter(Boolean) as string[];
  const lines = gone.length ? [`Removed ${new Intl.ListFormat('en-GB').format(gone)}.`] : [];
  if (u.removedGear) lines.push(`Removed ${plural(u.removedGear, 'grinder, method or water', 'grinders, methods or waters')}.`);
  if (!lines.length) lines.push('Nothing was removed.');
  if (u.keptBags) lines.push(`Kept ${plural(u.keptBags, 'coffee or bag', 'coffees or bags')} changed since.`);
  if (u.keptGear) lines.push(`Kept ${plural(u.keptGear, 'grinder, method or water', 'grinders, methods or waters')} still in use.`);
  return lines;
}
