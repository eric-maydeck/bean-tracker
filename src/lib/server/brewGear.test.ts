import { describe, it, expect } from 'vitest';
import { createDb } from './db';
import { gearOfRow, guessedTools, guessToolKind, loadToolKinds, readGear, splitTools, toolColumns, type ToolKind } from './brewGear';

const kinds = (o: Record<string, ToolKind> = {}) => new Map(Object.entries(o));
const four = ['Cafec Abaca', 'Cafec T90', 'Sibarist Fast', 'Switch base'];

describe('readGear', () => {
  it('ticked filter: dripper is the whole name', () => {
    expect(readGear('V60 Ceramic Pearl - 02', four, ['Cafec Abaca'], kinds(), null)).toEqual({
      dripper: 'V60 Ceramic Pearl - 02', filter: 'Cafec Abaca', filters: ['Cafec Abaca'], tools: {}
    });
  });
  it('splits ticked filter from accessory', () => {
    const g = readGear('Switch', four, ['Cafec Abaca', 'Switch base'], kinds({ 'Switch base': 'accessory' }), null);
    expect(g).toMatchObject({ filter: 'Cafec Abaca', tools: { accessory: ['Switch base'] } });
  });
  it('two ticked filters: no single filter', () => {
    const g = readGear('V60', four, ['Cafec Abaca', 'Cafec T90'], kinds(), null);
    expect(g.filter).toBeNull();
    expect(g.filters).toHaveLength(2);
  });
  it('nothing ticked, many tools: whole name, no filter', () => {
    expect(readGear('V60 Neo Tritan - 02', four, [], kinds(), null)).toMatchObject({ dripper: 'V60 Neo Tritan - 02', filter: null });
  });
  it('nothing ticked, many tools: filters is empty, not every tool', () => {
    expect(readGear('V60', four, [], kinds(), null).filters).toEqual([]);
  });
  it('nothing ticked, one filter plus accessories: that filter', () => {
    const g = readGear('Switch', ['Cafec Abaca', 'Switch base'], [], kinds({ 'Switch base': 'accessory' }), null);
    expect(g).toMatchObject({ dripper: 'Switch', filter: 'Cafec Abaca', filters: ['Cafec Abaca'] });
  });
  it('nothing ticked, old shape: split name', () => {
    expect(readGear('V60 - Cafec T90', [], [], kinds(), 'Cafec T90 filters')).toMatchObject({ dripper: 'V60', filter: 'Cafec T90' });
  });
  it('nothing ticked, one tool: it is the filter', () => {
    expect(readGear('Deep 27', ['Cafec Abaca+'], [], kinds(), 'Cafec Abaca+')).toMatchObject({ dripper: 'Deep 27', filter: 'Cafec Abaca+' });
  });
  it('a saved accessory kind keeps the fallback filter out of filters', () => {
    expect(readGear('ORB Long Soup - Aeropress', [], [], kinds({ Aeropress: 'accessory' }), null)).toMatchObject({
      dripper: 'ORB Long Soup', filter: null, filters: [], tools: { accessory: ['Aeropress'] }
    });
  });
  it('a method with no filter in its name reads the ticked filter', () => {
    expect(readGear('Gabi Master A', four, ['Kalita Wave 155'], kinds(), null)).toMatchObject({ dripper: 'Gabi Master A', filter: 'Kalita Wave 155' });
  });
});

describe('splitTools', () => {
  it('splits, strips " filters", trims, drops blanks', () => {
    expect(splitTools('Cafec T90 filters\x1f Abaca \x1f')).toEqual(['Cafec T90', 'Abaca']);
    expect(splitTools(null)).toEqual([]);
  });
});

describe('toolColumns', () => {
  it('selects the ticked and method tool names', () => {
    const db = createDb(':memory:');
    db.exec(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m', 'V60', 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('t1', 'm', 'Cafec Abaca filters'), ('t2', 'm', 'Switch base');
      INSERT INTO beanconqueror_brews (bc_uuid, bc_created_at, preparation_id, imported_at) VALUES ('u', '2026-01-01T00:00:00.000Z', 'm', 'x');
      INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('u', 't1')`);
    const r = db.prepare(`SELECT ${toolColumns()} FROM beanconqueror_brews b JOIN beanconqueror_methods m ON m.id = b.preparation_id`).get() as { ticked: string; mtools: string };
    expect(splitTools(r.ticked)).toEqual(['Cafec Abaca']);
    expect(splitTools(r.mtools).sort()).toEqual(['Cafec Abaca', 'Switch base']);
  });
});

describe('loadToolKinds', () => {
  const setup = (ticks: string[][], saved: [string, string][] = []) => {
    const db = createDb(':memory:');
    db.prepare(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m', 'V60', 'x')`).run();
    const names = [...new Set(ticks.flat())];
    for (const n of names) db.prepare(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES (?, 'm', ?)`).run(n, n);
    ticks.forEach((t, i) => t.forEach((n) => db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, ?)`).run(`b${i}`, n)));
    for (const [n, k] of saved) db.prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES (?, ?, 'x')`).run(n, k);
    return loadToolKinds(db);
  };
  it('saved beats catalog', () => expect(setup([['Cafec Abaca']], [['Cafec Abaca', 'accessory']]).get('Cafec Abaca')).toBe('accessory'));
  it('non-catalog beside a catalog filter is an accessory', () =>
    expect(setup([['Cafec Abaca', 'Switch base']]).get('Switch base')).toBe('accessory'));
  it('non-catalog alone is a filter', () => expect(setup([['House paper']]).get('House paper')).toBe('filter'));
  it('saved but never ticked is included', () => expect(setup([], [['Old', 'accessory']]).get('Old')).toBe('accessory'));
});

describe('guessToolKind', () => {
  it.each([
    ['Basket', 'basket'], ['Portafilter', 'portafilter'], ['Simsun', 'accessory'], ['18g VST', 'basket'], ['IMS Competition', 'basket'], ['Pullman', 'basket'], ['Naked', 'portafilter'], ['Bottomless', 'portafilter'],
    ['Spouted', 'portafilter'], ['Normcore Tamper', 'tamper'], ['Paper filter', 'filter'], ['Puck screen', 'puckscreen'], ['Mesh', 'puckscreen'],
    ['Bottom paper', 'filter'], ['Pebble', 'accessory']
  ])('%s -> %s', (name, kind) => expect(guessToolKind(name)).toBe(kind));
});

describe('espresso tool kinds', () => {
  const setup = (opts: { tools: string[]; ticks?: [string, string][]; saved?: [string, string][] }) => {
    const db = createDb(':memory:');
    db.exec(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('v', 'V60', 'POUR OVER', 'x'), ('e', 'Machine', 'ESPRESSO', 'x')`);
    for (const n of opts.tools) db.prepare(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES (?, 'e', ?)`).run(`e-${n}`, n);
    for (const [method, n] of opts.ticks ?? []) {
      db.prepare(`INSERT OR IGNORE INTO beanconqueror_method_tools (uuid, method_id, name) VALUES (?, ?, ?)`).run(`${method}-${n}`, method, n);
      db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, ?)`).run(`b-${method}`, `${method}-${n}`);
    }
    for (const [n, k] of opts.saved ?? []) db.prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES (?, ?, 'x')`).run(n, k);
    return db;
  };
  it('guesses tools of an espresso method and reports them', () => {
    const db = setup({ tools: ['18g VST', 'Pebble'] });
    expect(loadToolKinds(db).get('18g VST')).toBe('basket');
    expect([...guessedTools(db)].sort()).toEqual(['18g VST', 'Pebble']);
  });
  it('a tool ticked on a filter brew and a shot keeps its filter kind', () => {
    const db = setup({ tools: ['House paper'], ticks: [['v', 'House paper']] });
    expect(loadToolKinds(db).get('House paper')).toBe('filter');
    expect(guessedTools(db).has('House paper')).toBe(false);
  });
  it('a soup method filters ticked on filter brews stay filter', () => {
    const db = setup({ tools: [], ticks: [['v', 'Cafec Abaca']] });
    db.exec(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('s', 'Soup', 'ESPRESSO', 'x');
      INSERT INTO brewer_types (name, type, updated_at) VALUES ('Soup', 'soup', 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('s-a', 's', 'Cafec Abaca')`);
    expect(loadToolKinds(db).get('Cafec Abaca')).toBe('filter');
    expect(guessedTools(db).has('Cafec Abaca')).toBe(false);
  });
  it('puck paper tools are guessed as filters; a leftover puckpaper row is ignored', () => {
    const db = setup({ tools: ['Puck paper', 'Old'], saved: [['Old', 'puckpaper']] });
    expect(loadToolKinds(db).get('Puck paper')).toBe('filter');
    expect(loadToolKinds(db).get('Old')).toBe('accessory');
  });
  it('a saved kind wins and clears the guess; junk is ignored', () => {
    const db = setup({ tools: ['Pebble', 'Odd'], saved: [['Pebble', 'basket'], ['Odd', 'bogus']] });
    expect(loadToolKinds(db).get('Pebble')).toBe('basket');
    expect(loadToolKinds(db).get('Odd')).toBe('accessory');
    expect([...guessedTools(db)]).toEqual(['Odd']);
  });
  const kinds = new Map<string, ToolKind>([['B', 'basket'], ['P1', 'puckscreen'], ['P2', 'puckscreen']]);
  it('nothing ticked: the only tool of each kind', () =>
    expect(readGear('Machine', ['B', 'P1', 'P2'], [], kinds, null, 'espresso').tools).toEqual({ basket: ['B'] }));
  it('two puck screens ticked: both', () =>
    expect(readGear('Machine', ['B', 'P1', 'P2'], ['P1', 'P2'], kinds, null, 'espresso').tools).toEqual({ puckscreen: ['P1', 'P2'] }));
  it('gearOfRow derives the group from the style', () => {
    const r = { method: 'Machine', tools: null, ticked: null, mtools: ['B', 'P1', 'P2'].join('\x1f'), style: 'ESPRESSO' };
    expect(gearOfRow(r, kinds).tools).toEqual({ basket: ['B'] });
    expect(gearOfRow({ ...r, style: 'POUR OVER' }, kinds).tools).toEqual({});
  });
  it('a soup-typed method keeps a stored filter card and a catalog filter name (not guessed)', () => {
    const db = setup({ tools: [] });
    db.exec(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('s', 'Soup', 'ESPRESSO', 'x');
      INSERT INTO brewer_types (name, type, updated_at) VALUES ('Soup', 'soup', 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('s-a', 's', 'Aeropress filters'), ('s-c', 's', 'Cafec Abaca filters');
      INSERT INTO main.gear_details (kind, name, fields, created_at, updated_at) VALUES ('filter', 'Aeropress', '{}', 'x', 'x')`);
    const k = loadToolKinds(db);
    expect(k.get('Aeropress')).toBe('filter');
    expect(k.get('Cafec Abaca')).toBe('filter');
    expect([...guessedTools(db)]).toEqual([]);
  });
  it('a shot method named "X - Y" with one tool keeps the parsed dripper and its espresso group', () => {
    const r = { method: 'Gaggia - IMS', tools: null, ticked: null, mtools: 'B', style: 'ESPRESSO' };
    const gear = gearOfRow(r, kinds);
    expect(gear.dripper).toBe('Gaggia');
    expect(gear.tools).toEqual({ basket: ['B'] });
    expect(gearOfRow({ ...r, mtools: 'B\x1fP1' }, kinds).dripper).toBe('Gaggia - IMS');
    expect(gearOfRow({ ...r, style: 'POUR OVER' }, kinds, new Map([['Gaggia', 'espresso']])).tools).toEqual({ basket: ['B'] });
  });
});

// "SSP High Uniformity" is a catalog burr; the rest are invented.
describe('burr sets (#189)', () => {
  const BURR = 'SSP High Uniformity';
  // Methods 'v' (pour-over) and 'e' (espresso): each lists its tools; ticks are on one brew of that method.
  const setup = (listed: { v?: string[]; e?: string[] }, ticks: ['v' | 'e', string][] = []) => {
    const db = createDb(':memory:');
    db.exec(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('v', 'V60', 'POUR OVER', 'x'), ('e', 'Machine', 'ESPRESSO', 'x')`);
    const tool = db.prepare(`INSERT OR IGNORE INTO beanconqueror_method_tools (uuid, method_id, name) VALUES (?, ?, ?)`);
    for (const m of ['v', 'e'] as const) for (const n of listed[m] ?? []) tool.run(`${m}-${n}`, m, n);
    for (const [m, n] of ticks) {
      tool.run(`${m}-${n}`, m, n);
      db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, ?)`).run(`b-${m}`, `${m}-${n}`);
    }
    return db;
  };
  const save = (db: ReturnType<typeof createDb>, name: string, kind: string) =>
    db.prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES (?, ?, 'x')`).run(name, kind);
  const row = (method: string, mtools: string[], ticked: string[], style = 'POUR OVER') =>
    ({ method, tools: null, ticked: ticked.join('\x1f') || null, mtools: mtools.join('\x1f'), style });

  it('a catalog burr alone on a pour-over brew: a burr set, not guessed, no filter', () => {
    const db = setup({}, [['v', BURR]]);
    const k = loadToolKinds(db);
    expect(k.get(BURR)).toBe('burrs');
    expect(guessedTools(db).has(BURR)).toBe(false);
    expect(gearOfRow(row('V60', [BURR], [BURR]), k)).toMatchObject({ filter: null, filters: [], tools: { burrs: [BURR] } });
  });
  it('a catalog burr beside a non-catalog paper: the paper is the filter', () => {
    const db = setup({}, [['v', 'House paper'], ['v', BURR]]);
    const k = loadToolKinds(db);
    expect(k.get('House paper')).toBe('filter');
    expect(gearOfRow(row('V60', ['House paper', BURR], ['House paper', BURR]), k)).toMatchObject({ filter: 'House paper', tools: { burrs: [BURR] } });
  });
  it('the word burr, burrs or SSP is a guess until the kind is saved', () => {
    const names = ['Burr set A', 'Odd burrs', 'SSP Oddity'];
    const db = setup({}, names.map((n) => ['v', n]));
    for (const n of names) expect(loadToolKinds(db).get(n)).toBe('burrs');
    expect([...guessedTools(db)].sort()).toEqual([...names].sort());
    save(db, 'Burr set A', 'burrs');
    expect(loadToolKinds(db).get('Burr set A')).toBe('burrs');
    expect(guessedTools(db).has('Burr set A')).toBe(false);
  });
  it('a saved kind wins over a catalog burr name', () => {
    const db = setup({ e: [BURR] });
    save(db, BURR, 'basket');
    expect(loadToolKinds(db).get(BURR)).toBe('basket');
    expect([...guessedTools(db)]).toEqual([]);
  });
  it('a catalog burr beats a stored filter card', () => {
    const db = setup({ e: [BURR] }, [['v', BURR]]);
    db.prepare(`INSERT INTO main.gear_details (kind, name, fields, created_at, updated_at) VALUES ('filter', ?, '{}', 'x', 'x')`).run(BURR);
    expect(loadToolKinds(db).get(BURR)).toBe('burrs');
  });
  it('a burr as a pour-over method\'s only tool, never ticked, is not its filter', () => {
    const k = loadToolKinds(setup({ v: [BURR] }));
    expect(gearOfRow({ ...row('V60', [BURR], []), tools: BURR }, k)).toMatchObject({ dripper: 'V60', filter: null, filters: [], tools: {} });
  });
  it('a method listing a burr the brew did not tick counts for nothing', () => {
    const k = loadToolKinds(setup({ e: [BURR] }));
    expect(gearOfRow(row('Machine', [BURR], [], 'ESPRESSO'), k).tools).toEqual({});
    expect(gearOfRow(row('V60', ['House paper', BURR], []), new Map(k).set('House paper', 'filter'))).toMatchObject({ filter: 'House paper', tools: {} });
  });

  it('a method named "V60 - <catalog burr>" with no tool rows: dripper V60, no filter', () => {
    expect(gearOfRow(row('V60 - ' + BURR, [], []), loadToolKinds(createDb(':memory:')))).toEqual({ dripper: 'V60', filter: null, filters: [], tools: {} });
  });

  // A burr belongs to the grinder: ticked or listed, the rest of the brew reads as if the method had none.
  describe('never changes the rest of the gear', () => {
    const k = new Map<string, ToolKind>([['B', 'basket'], ['Burr set A', 'burrs'], ['House paper', 'filter']]);
    const read = (method: string, mtools: string[], ticked: string[], style = 'POUR OVER') => gearOfRow({ ...row(method, mtools, ticked, style), tools: mtools.join(', ') || null }, k);
    it('espresso: only the burr ticked keeps the method\'s basket', () => {
      expect(read('Machine', ['B', 'Burr set A'], ['Burr set A'], 'ESPRESSO')).toMatchObject({ dripper: 'Machine', tools: { basket: ['B'], burrs: ['Burr set A'] } });
    });
    it.each(['V60 - House paper', 'V60'])('pour-over "%s": only the burr ticked, or nothing, reads as without the burr', (method) => {
      const without = read(method, ['House paper'], []);
      expect(without).toMatchObject({ dripper: 'V60', filter: 'House paper', tools: {} });
      expect(read(method, ['House paper', 'Burr set A'], [])).toEqual(without);
      expect(read(method, ['House paper', 'Burr set A'], ['Burr set A'])).toEqual({ ...without, tools: { burrs: ['Burr set A'] } });
    });
    it('paper and burr both ticked', () => {
      expect(read('V60 - House paper', ['House paper', 'Burr set A'], ['House paper', 'Burr set A']))
        .toEqual({ dripper: 'V60 - House paper', filter: 'House paper', filters: ['House paper'], tools: { burrs: ['Burr set A'] } });
    });
  });
});
