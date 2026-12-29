import { spawnSync } from 'node:child_process';
import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '../src/lib/server/accounts.ts';
import { listAudit } from '../src/lib/server/audit.ts';
import { buildExport, exportView, saveChoices } from '../src/lib/server/bqExport.ts';
import { createCoffee } from '../src/lib/server/coffees.ts';
import { keepExport } from '../src/lib/server/keptExport.ts';
import { linkBeanConquerorBean } from '../src/lib/server/beanConquerorLinks.ts';
import { NEW_BEAN_TEMPLATE } from '../src/lib/server/bqPatch.ts';
import { bean, load as loadBeans } from '../src/lib/server/fixtures/beanconqueror/bags.ts';
import { getDb, withAccount } from '../src/lib/server/db.ts';
import { getSharedDb } from '../src/lib/server/sharedDb.ts';
import { GET } from '../src/routes/admin/users/[username]/bq-export/+server.ts';
import { load } from '../src/routes/admin/users/[username]/+page.server.ts';

const script = (...args: string[]) => spawnSync(process.execPath, ['scripts/bq-account.ts', ...args], { maxBuffer: 1 << 26 });
const text = (b: Buffer) => b.toString('utf8');

// An account with a kept export that differs from its coffees in two fields (name and farm) and lacks one of them.
async function seedBqAccount(id: number, name: string): Promise<void> {
  await withAccount(id, async () => {
    const db = getDb();
    const coffee = (coffee_name: string) => createCoffee(db, {
      roaster: 'Acme', coffee_name, origin: null, roast_level: null, processing: null, amount_g: null, cost: null,
      roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null,
      image_url: null, product_url: null
    }).id;
    const linked = coffee(name);
    db.prepare(`UPDATE coffees SET farm = 'Hill' WHERE id = ?`).run(linked);
    coffee(`${name} two`);
    loadBeans(db, [bean('u1')]);
    linkBeanConquerorBean(db, 'u1', linked);
    const kept = { ...structuredClone(NEW_BEAN_TEMPLATE), config: { uuid: 'u1', unix_timestamp: 1 }, name: 'Old name', roaster: 'Acme' };
    const zip = new JSZip();
    zip.file('Beanconqueror.json', JSON.stringify({ BEANS: [kept], BREWS: [] }), { date: new Date(Date.UTC(2026, 11, 20, 9, 14)) });
    await keepExport(db, id, await zip.generateAsync({ type: 'uint8array' }), 1);
  });
}

/** Every entry, parsed. A new bean's creation time is the moment of the build, so it is left out. */
async function unzipExport(bytes: Uint8Array): Promise<Record<string, unknown>> {
  const zip = await JSZip.loadAsync(bytes);
  return Object.fromEntries(await Promise.all(Object.values(zip.files).map(async (f) =>
    [f.name, JSON.parse(await f.async('string'), (k, v) => (k === 'unix_timestamp' ? 0 : v))] as const)));
}

let target: number;
let boss: number;
const inTarget = <T>(fn: () => T): T => withAccount(target, fn);
const choices = () => inTarget(() => getDb().prepare('SELECT coffee_id, field, sig, ticked FROM bq_export_choices ORDER BY coffee_id, field').all());

beforeAll(async () => {
  const shared = getSharedDb();
  boss = createAccount(shared, { username: 'boss', role: 'owner' }).id;
  target = createAccount(shared, { username: 'target', role: 'user' }).id;
  createAccount(shared, { username: 'empty', role: 'user' });
  const gone = createAccount(shared, { username: 'gone', role: 'user' }).id;
  shared.prepare('UPDATE accounts SET purged_at = 1 WHERE id = ?').run(gone);
  // The admin's own data differs from the target's, so reading the wrong database shows.
  await seedBqAccount(boss, 'Bossbean');
  await seedBqAccount(target, 'Alpha');
});

describe('bq-account.ts export', () => {
  it('writes the zip the admin download and the page make, with the saved choices, and logs it', async () => {
    // Untick one of the two changes, as the page would save it.
    const list = await inTarget(async () => {
      const v = (await exportView(getDb(), target))!;
      const picks = [...v.coffees.flatMap((c) => c.rows), ...v.newBeans].map((r) => ({ key: r.key, sig: r.sig, ticked: !r.key.endsWith(':farm') }));
      return (await saveChoices(getDb(), target, picks)).list;
    });
    const before = choices();
    expect(before).toHaveLength(1);
    const page = await inTarget(() => buildExport(getDb(), target, list));

    const res = await (GET as (e: never) => Promise<Response>)({
      locals: { account: { id: boss, username: 'boss', displayName: null, role: 'owner' } }, params: { username: 'target' }
    } as never);
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="Beanconqueror.zip"');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const admin = new Uint8Array(await res.arrayBuffer());

    const cli = script('export', 'target');
    expect(text(cli.stderr)).toContain('1 change, 1 new bean');
    expect(cli.status).toBe(0);

    const want = await unzipExport(page.zip);
    expect(JSON.stringify(want)).toContain('Alpha two');
    expect(JSON.stringify(want)).not.toContain('Bossbean');
    expect(await unzipExport(admin)).toEqual(want);
    expect(await unzipExport(new Uint8Array(cli.stdout))).toEqual(want);
    expect(choices()).toEqual(before);
    expect(listAudit(getSharedDb(), {}).map((r) => [r.action, r.actorId, r.accountId, r.detail])).toEqual([
      ['bq_export', null, target, { changes: 1, newBeans: 1 }],
      ['bq_export', boss, target, { changes: 1, newBeans: 1 }]
    ]);
  });

  it('--counts prints the counts, builds and logs nothing', () => {
    const logged = listAudit(getSharedDb(), {}).length;
    const r = script('export', 'TARGET', '--counts');
    expect([r.status, text(r.stdout), text(r.stderr).trim().split('\n').at(-1)]).toEqual([0, '', '1 change, 1 new bean']);
    expect(listAudit(getSharedDb(), {})).toHaveLength(logged);
  });

  it.each([
    [['export', 'nobody'], 'no such account: nobody'],
    [['export', 'gone'], 'no such account: gone'],
    [['export', 'empty'], 'There is no BQ export to build from. Import one first.'],
    [['export', 'empty', '--counts'], 'There is no BQ export to build from. Import one first.'],
    [['export'], 'usage:'],
    [['export', 'target', '--count'], 'usage:'],
    [['list'], 'usage:']
  ])('%j: a message on stderr, exit 1, nothing on stdout', (args, message) => {
    const r = script(...args);
    expect(text(r.stderr)).toContain(message);
    expect([r.status, r.stdout.length]).toEqual([1, 0]);
  });

  it('the account page gets the date and counts, and no row for an account with no export', async () => {
    const view = (username: string) => (load as (e: unknown) => { bqExport: unknown })({
      locals: { account: { id: boss, username: 'boss', displayName: null, role: 'owner' } }, params: { username }
    }).bqExport;
    expect(await view('target')).toEqual({ exportedAt: '2026-12-20T09:14:00', changes: 1, newBeans: 1 });
    expect(view('empty')).toBeNull();
  });

  it('nothing selected: exit 1 and no zip', async () => {
    await inTarget(async () => {
      const v = (await exportView(getDb(), target))!;
      await saveChoices(getDb(), target, [...v.coffees.flatMap((c) => c.rows), ...v.newBeans].map((r) => ({ key: r.key, sig: r.sig, ticked: false })));
    });
    const r = script('export', 'target');
    expect(text(r.stderr)).toContain('Nothing is selected to export.');
    expect([r.status, r.stdout.length]).toEqual([1, 0]);
  });

  it('refuses to write a zip to a terminal', () => {
    // A real terminal isn't available here, so the child is told it has one.
    const r = spawnSync(process.execPath, ['--import', 'data:text/javascript,process.stdout.isTTY=true', 'scripts/bq-account.ts', 'export', 'target']);
    expect(text(r.stderr)).toContain('Send the zip to a file: node scripts/bq-account.ts export <username> > Beanconqueror.zip');
    expect([r.status, r.stdout.length]).toEqual([1, 0]);
  });
});
