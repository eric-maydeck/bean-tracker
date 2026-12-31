import type { DatabaseSync } from 'node:sqlite';
import { hasBurrWord, isCatalogBurr } from '#lib/burrCatalog.ts';
import { isCatalogFilter } from '#lib/filterCatalog.ts';
import { ESPRESSO_TOOL_KINDS, TOOL_KINDS, type ToolKind } from '#lib/gear.ts';
import { BREWER_LABEL, BREWER_TYPES, brewGroup, type BrewerType, type BrewGroup } from '#lib/insightsUrl.ts';
import { brewerType, parseMethod } from './insights/facts';

export type { ToolKind } from '#lib/gear.ts';
export interface BrewGear { dripper: string | null; filter: string | null; filters: string[]; tools: Partial<Record<ToolKind, string[]>> }

// Select columns for a brew's ticked tool names and its method's tool names (char(31)-joined). One fragment for every reader.
export const toolColumns = (brew = 'b', method = 'm') =>
  `(SELECT group_concat(t.name, char(31)) FROM beanconqueror_brew_tools bt JOIN beanconqueror_method_tools t ON t.uuid = bt.tool_uuid WHERE bt.brew_uuid = ${brew}.bc_uuid) AS ticked,
   (SELECT group_concat(t.name, char(31)) FROM beanconqueror_method_tools t WHERE t.method_id = ${method}.id) AS mtools`;

const stripName = (n: string) => n.replace(/ filters$/i, '').trim();
export const splitTools = (s: string | null): string[] => (s ?? '').split('\x1f').map(stripName).filter(Boolean);

// The names Bean Conqueror holds as tools: a saved kind alone doesn't make one.
export const bqToolNames = (db: DatabaseSync): Set<string> =>
  new Set((db.prepare(`SELECT name FROM beanconqueror_method_tools`).all() as { name: string }[]).flatMap((r) => splitTools(r.name)));

// A tool name's likely kind, first match (a puck paper is a Filter).
export function guessToolKind(name: string): ToolKind {
  if (/basket|vst|\bims\b|pullman|\b\d{1,2}(\.\d)?\s?g\b/i.test(name)) return 'basket';
  if (/portafilter|bottomless|naked|spouted/i.test(name)) return 'portafilter';
  if (/tamp/i.test(name)) return 'tamper';
  if (/filter|paper/i.test(name)) return 'filter'; // puck papers are filters too
  if (/screen|mesh/i.test(name)) return 'puckscreen';
  return 'accessory';
}

// A method's brew group: its style, or the brewer type set on its name (or the dripper part of it).
export function methodGroup(style: string | null, name: string | null, tools: string | null, overrides: Map<string, BrewerType>): BrewGroup {
  const n = name?.trim() ?? '';
  return brewGroup(brewerType(style, overrides.get(n) ?? overrides.get(parseMethod(n, tools).dripper ?? '')));
}

// Kind of every tool name ticked on a brew, listed on an espresso/soup method, or saved in tool_kinds (spec section 5, step 1).
// A burr set (a catalog name, or the word, which is a guess) is settled first, on every brew type, and sits out the filter rules.
// The saved kind beats all.
function resolveToolKinds(db: DatabaseSync): { kinds: Map<string, ToolKind>; guessed: Set<string> } {
  const overrides = loadBrewTypeOverrides(db);
  const group = new Map<string, BrewGroup>();
  for (const m of db.prepare(`SELECT id, name, preparation_style AS style, preparation_tools AS tools FROM beanconqueror_methods`).all() as { id: string; name: string | null; style: string | null; tools: string | null }[])
    group.set(m.id, methodGroup(m.style, m.name, m.tools, overrides));
  type Tool = { name: string; group: BrewGroup };
  // every ticked tool is a method tool, so these are all the names
  const tools = (db.prepare(`SELECT name, method_id AS method FROM beanconqueror_method_tools`).all() as { name: string; method: string }[])
    .map((r): Tool => ({ name: stripName(r.name), group: group.get(r.method) ?? 'filter' }));
  const burrs = new Set(tools.map((x) => x.name).filter((n) => isCatalogBurr(n) || hasBurrWord(n)));
  const byBrew = new Map<string, Tool[]>();
  for (const r of db.prepare(`SELECT bt.brew_uuid AS brew, t.name, t.method_id AS method FROM beanconqueror_brew_tools bt JOIN beanconqueror_method_tools t ON t.uuid = bt.tool_uuid`).all() as { brew: string; name: string; method: string }[]) {
    const name = stripName(r.name);
    if (!burrs.has(name)) byBrew.set(r.brew, [...(byBrew.get(r.brew) ?? []), { name, group: group.get(r.method) ?? 'filter' }]);
  }
  const kinds = new Map<string, ToolKind>();
  const onFilter = (all: Tool[]) => all.filter((x) => x.group === 'filter').map((x) => x.name);
  // (a) the #184 rule, then (b) the rest ticked on filter brews are filters (so a tool also on a shot keeps its kind)
  for (const all of byBrew.values()) {
    const names = onFilter(all), beside = names.some(isCatalogFilter);
    for (const n of names) if (!isCatalogFilter(n) && beside) kinds.set(n, 'accessory');
  }
  for (const all of byBrew.values()) for (const n of onFilter(all)) if (!kinds.has(n)) kinds.set(n, 'filter');
  // (c) names ticked on, or listed on, an espresso/soup method: guess from the name
  const guessed = new Set<string>();
  // A name with a card under a tool kind keeps that kind; a catalog filter is a filter; only the rest is guessed from the name.
  const stored = new Map((db.prepare(`SELECT name, kind FROM gear_details WHERE kind IN (${TOOL_KINDS.map(() => '?').join(',')}) ORDER BY updated_at`).all(...TOOL_KINDS) as { name: string; kind: ToolKind }[]).map((r) => [r.name, r.kind]));
  const listed = tools.filter((x) => !burrs.has(x.name));
  for (const x of [...byBrew.values()].flat().concat(listed))
    if (x.group !== 'filter' && !kinds.has(x.name)) {
      const known = stored.get(x.name) ?? (isCatalogFilter(x.name) ? 'filter' : null);
      kinds.set(x.name, known ?? guessToolKind(x.name));
      if (!known) guessed.add(x.name);
    }
  for (const all of byBrew.values()) for (const x of all) if (!kinds.has(x.name)) kinds.set(x.name, 'filter');
  for (const n of burrs) {
    kinds.set(n, 'burrs');
    if (!isCatalogBurr(n)) guessed.add(n);
  }
  for (const r of db.prepare(`SELECT name, kind FROM tool_kinds`).all() as { name: string; kind: string }[]) {
    const kind = TOOL_KINDS.find((k) => k === r.kind);
    if (kind) { kinds.set(r.name, kind); guessed.delete(r.name); }
  }
  return { kinds, guessed };
}
export const loadToolKinds = (db: DatabaseSync): Map<string, ToolKind> => resolveToolKinds(db).kinds;
// Tool names whose kind is only a guess from the name (no saved kind).
export const guessedTools = (db: DatabaseSync): Set<string> => resolveToolKinds(db).guessed;

const kindOf = (kinds: Map<string, ToolKind>, n: string): ToolKind => kinds.get(n) ?? 'filter';
const isFilter = (kinds: Map<string, ToolKind>, n: string) => kindOf(kinds, n) === 'filter';
const byKind = (kinds: Map<string, ToolKind>, names: string[]): BrewGear['tools'] => {
  const out: BrewGear['tools'] = {};
  for (const n of names) { const k = kindOf(kinds, n); if (k !== 'filter') (out[k] ??= []).push(n); }
  return out;
};

// Burrs belong to the grinder: ticked or only listed, one never changes how the rest of the gear is read.
export function readGear(method: string | null, methodTools: string[], ticked: string[], kinds: Map<string, ToolKind>, legacyTools: string | null, group: BrewGroup = 'filter'): BrewGear {
  const isBurr = (n: string) => kindOf(kinds, n) === 'burrs';
  const rest = methodTools.filter((n) => !isBurr(n)), burrs = ticked.filter(isBurr);
  // the method's tool text names every tool, so it is rebuilt when a burr comes out
  const text = rest.length < methodTools.length ? rest.join(', ') || null : legacyTools;
  const gear = readRest(method, rest, ticked.filter((n) => !isBurr(n)), kinds, text, group);
  if (burrs.length) gear.tools.burrs = burrs;
  return gear;
}

function readRest(method: string | null, methodTools: string[], ticked: string[], kinds: Map<string, ToolKind>, legacyTools: string | null, group: BrewGroup): BrewGear {
  const pick = (dripper: string | null, fs: string[], rest: string[]): BrewGear => ({ dripper, filter: fs.length === 1 ? fs[0] : null, filters: fs, tools: byKind(kinds, rest) });
  if (!method) return pick(null, [], []);
  if (ticked.length) return pick(method.trim(), ticked.filter((n) => isFilter(kinds, n)), ticked.filter((n) => !isFilter(kinds, n)));
  if (group !== 'filter' && methodTools.length) { // nothing ticked on a shot or soup: the method's only tool of each kind
    const only = (k: ToolKind) => { const xs = methodTools.filter((n) => kindOf(kinds, n) === k); return xs.length === 1 ? xs : []; };
    // one tool: the method's dripper is the part before " - ", as on the filter path (a card, override and details keyed by it)
    return pick(methodTools.length >= 2 ? method.trim() : parseMethod(method, legacyTools).dripper, only('filter'), [...ESPRESSO_TOOL_KINDS, 'accessory' as const].flatMap(only));
  }
  const old = parseMethod(method, legacyTools);
  if (methodTools.length >= 2) { // nothing ticked on a multi-tool method: its one Filter-kind tool, else unknown
    const fs = methodTools.filter((n) => isFilter(kinds, n));
    return pick(method.trim(), fs.length === 1 ? fs : [], []);
  }
  if (!old.filter) return pick(old.dripper, [], []);
  // a filter named only in the method's text has no tool row, so no resolved kind: a catalog burr is still a burr
  const kind = kinds.get(old.filter) ?? (isCatalogBurr(old.filter) ? 'burrs' : 'filter');
  if (kind === 'filter') return pick(old.dripper, [old.filter], []);
  return pick(old.dripper, [], kind === 'burrs' ? [] : [old.filter]); // an unticked burr counts for nothing
}

// The shared reader step: a query row that selected toolColumns() plus method/tools (and style, for the brew group) -> its gear.
export function gearOfRow(r: { method: string | null; tools: string | null; ticked: string | null; mtools: string | null; style?: string | null }, kinds: Map<string, ToolKind>, overrides?: Map<string, BrewerType>): BrewGear {
  const args = [r.method, splitTools(r.mtools), splitTools(r.ticked), kinds, r.tools] as const;
  const gear = readGear(...args);
  const group = methodGroup(r.style ?? null, r.method, r.tools, overrides ?? new Map());
  return group === 'filter' ? gear : readGear(...args, group);
}

// Dripper name -> the brew type this account set on it (brewer_types, per person; never gear_details).
export function loadBrewTypeOverrides(db: DatabaseSync): Map<string, BrewerType> {
  const out = new Map<string, BrewerType>();
  for (const r of db.prepare(`SELECT name, type FROM brewer_types`).all() as { name: string; type: string }[]) {
    const type = BREWER_TYPES.find((t) => t === r.type);
    if (type) out.set(r.name, type);
  }
  return out;
}

// Upsert a brewer's type; null removes it (follow BQ).
export function setBrewerType(db: DatabaseSync, name: string, type: BrewerType | null, now = new Date()): void {
  if (!type) db.prepare(`DELETE FROM brewer_types WHERE name = ?`).run(name);
  else db.prepare(`INSERT INTO brewer_types (name, type, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET type = excluded.type, updated_at = excluded.updated_at`).run(name, type, now.toISOString());
}

export const brewTypeOfLabel = (label: unknown): BrewerType | null => BREWER_TYPES.find((t) => BREWER_LABEL[t] === label) ?? null;
