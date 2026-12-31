import { describe, it, expect } from 'vitest';
import { importSummary, keptNote, undoLines } from './importSummary';
import type { ImportChanges } from './server/beanconqueror';

const zero: ImportChanges = {
  beans: { new: 0, updated: 0 }, brews: { new: 0, updated: 0 }, waters: { new: 0, updated: 0 },
  autoLinked: 0, untracked: { total: 0, added: 0 }
};

describe('importSummary', () => {
  it('says nothing changed when everything is zero', () => {
    expect(importSummary(zero)).toEqual({ headline: 'Nothing changed.', lines: [], waiting: null });
  });
  it('omits zero parts and singularizes 1', () => {
    const r = importSummary({ ...zero, brews: { new: 12, updated: 1 }, beans: { new: 2, updated: 0 }, waters: { new: 1, updated: 0 } });
    expect(r.headline).toBeNull();
    expect(r.lines).toContain('12 new brews, 1 updated');
    expect(r.lines).toContain('2 new beans');
    expect(r.lines).toContain('1 new water');
  });
  it('names the noun when nothing is new', () => {
    const r = importSummary({ ...zero, beans: { new: 0, updated: 22 }, brews: { new: 0, updated: 1 }, waters: { new: 0, updated: 5 } });
    expect(r.lines).toEqual(['1 brew updated', '22 beans updated', '5 waters updated']);
  });
  it('reports links and untracked beans', () => {
    expect(importSummary({ ...zero, autoLinked: 1 }).lines).toContain('1 bean linked to its coffee');
    expect(importSummary({ ...zero, autoLinked: 2 }).lines).toContain('2 beans linked to their coffees');
    expect(importSummary({ ...zero, untracked: { total: 3, added: 2 } }).lines).toContain('3 beans not tracked yet (2 new)');
  });
});

it('a re-upload with standing untracked beans is still "nothing changed"', () => {
  expect(importSummary({ ...zero, untracked: { total: 3, added: 0 } })).toEqual({
    headline: 'Nothing changed.', lines: ['3 beans not tracked yet'], waiting: null
  });
});

describe('undoLines', () => {
  it('names gear kept only when there is some', () => {
    expect(undoLines({ beans: 1, brews: 2, coffees: 1, keptBags: 3, keptGear: 1, removedGear: 0 })).toEqual([
      'Removed 1 bean, 2 brews and 1 coffee.', 'Kept 3 coffees or bags changed since.', 'Kept 1 grinder, method or water still in use.'
    ]);
  });
  it('never says nothing was removed when gear was', () => {
    const u = { beans: 0, brews: 0, coffees: 0, keptBags: 0, keptGear: 0, removedGear: 17 };
    expect(undoLines(u)).toEqual(['Removed 17 grinders, methods or waters.']);
    expect(undoLines({ ...u, beans: 2, removedGear: 1 })).toEqual(['Removed 2 beans.', 'Removed 1 grinder, method or water.']);
    expect(undoLines({ ...u, removedGear: 0 })).toEqual(['Nothing was removed.']);
  });
});

describe('auto lines', () => {
  const c: ImportChanges = { ...zero, beans: { new: 287, updated: 0 }, untracked: { total: 287, added: 287 } };
  it.each([
    [284, 3, ['287 new beans', '284 coffees created'], '3 waiting for review'],
    [1, 0, ['287 new beans', '1 coffee created'], null],
    [0, 0, ['287 new beans'], null]
  ])('created %i, waiting %i', (created, waiting, lines, link) => {
    expect(importSummary(c, { batchId: created ? 1 : null, created, waiting })).toEqual({ headline: null, lines, waiting: link });
  });
  it('a re-upload with bags still waiting changed nothing', () => {
    const again = { ...zero, untracked: { total: 3, added: 0 } };
    expect(importSummary(again, { batchId: null, created: 0, waiting: 3 })).toEqual({ headline: 'Nothing changed.', lines: [], waiting: '3 waiting for review' });
  });
  it('without it the output is unchanged', () => {
    expect(importSummary(c, null)).toEqual(importSummary(c));
  });
});

it('says why an export was not kept', () => {
  expect(keptNote('kept')).toBeNull();
  expect(keptNote(undefined)).toBeNull();
  expect(keptNote('older')).toContain('older than the one kept');
  expect(keptNote('failed')).toContain("couldn't be kept");
});
