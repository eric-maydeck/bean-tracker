// Load test: N synthetic accounts (copies of one prod-copy folder), then page timings and load levels against the built server.
//   npm run build && node scripts/load-test.ts <prod-copy folder> [--accounts 100] [--levels 5,20,100] [--think 5] [--repeat 10] [--json out.json]
// Stdlib only, so the same file runs inside the production image. Works in a new temp folder (deleted at the end) and starts
// its own server on 127.0.0.1; the source copy is only read. A "user" opens a page every --think seconds on average;
// a level can fix its length, users:seconds (20:60). Stats pages and the rest are reported apart: they have separate targets.
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { cpus, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';

/** Nearest-rank percentile; NaN for no samples. */
export function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)] : NaN;
}

/** Seconds a level runs: about 100 page opens, kept between 12 and 30 s. */
export const levelSeconds = (users: number, think: number): number => Math.min(30, Math.max(12, Math.ceil((100 * think) / users)));

const token = (id: number) => `load-test-${id}`;
const name = (id: number) => `load${id}`;

// Image URLs move to loopback: the app's fetch guard refuses those, so boot can't download from real sites once per account.
export function takeOffline(db: DatabaseSync): void {
  for (const [table, col] of [['coffees', 'image_url'], ['roaster_images', 'image_url'], ['gear_details', 'image_url'], ['image_fills', 'url'], ['image_copies', 'url']])
    if (db.prepare(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`).get(table, col))
      db.exec(`UPDATE ${table} SET ${col} = 'https://127.0.0.1/' || substr(${col}, instr(${col}, '://') + 3) WHERE ${col} LIKE 'http%://%'`);
}

/** Copies the source's account 1 into `dir`, offline and signed in with token(1). */
export function seedFirst(src: string, dir: string): void {
  cpSync(join(src, 'shared.db'), join(dir, 'shared.db'));
  const first = join(dir, 'users', '1', 'account.db');
  mkdirSync(join(dir, 'users', '1'), { recursive: true });
  cpSync(join(src, 'users', '1', 'account.db'), first);
  const account = new DatabaseSync(first);
  takeOffline(account);
  account.close();
  const shared = new DatabaseSync(join(dir, 'shared.db'));
  takeOffline(shared);
  shared.exec('DELETE FROM sessions');
  shared.prepare(`UPDATE accounts SET username = ? WHERE id = 1`).run(name(1));
  signIn(shared, 1);
  shared.close();
}

const signIn = (shared: DatabaseSync, id: number) =>
  shared.prepare(`INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method) VALUES (?, ?, ?, ?, ?, 'password')`)
    .run(createHash('sha256').update(token(id)).digest('hex'), id, Date.now(), Date.now() + 86_400_000, Date.now());

/** Clones account 1 up to `count` accounts. */
export function cloneAccounts(dir: string, count: number): void {
  const shared = new DatabaseSync(join(dir, 'shared.db'));
  shared.exec('BEGIN');
  for (let id = 2; id <= count; id++) {
    mkdirSync(join(dir, 'users', String(id)));
    cpSync(join(dir, 'users', '1', 'account.db'), join(dir, 'users', String(id), 'account.db'));
    shared.prepare(`INSERT INTO accounts (id, username, role, created_at) VALUES (?, ?, 'user', ?)`).run(id, name(id), Date.now());
    signIn(shared, id);
  }
  shared.exec('COMMIT');
  shared.close();
}

/** Memory (MB) and CPU seconds of a process: /proc on Linux, ps elsewhere. */
function usage(pid: number): { rss: number; cpu: number } {
  if (existsSync(`/proc/${pid}/stat`)) {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /, '').split(' ');
    const rss = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]) / 1024;
    return { rss, cpu: (Number(stat[11]) + Number(stat[12])) / 100 };
  }
  const [rss, time] = execFileSync('ps', ['-o', 'rss=,time=', '-p', String(pid)], { encoding: 'utf8' }).trim().split(/\s+/);
  return { rss: Number(rss) / 1024, cpu: time.split(':').reduce((t, x) => t * 60 + Number(x), 0) };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise<number>((ok, fail) => {
  const s = createServer().once('error', fail).listen(0, '127.0.0.1', () => {
    const { port } = s.address() as { port: number };
    s.close(() => ok(port));
  });
});
const r1 = (n: number) => Math.round(n * 10) / 10;

async function main(): Promise<void> {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      accounts: { type: 'string', default: '100' }, levels: { type: 'string', default: '5,20,100' },
      think: { type: 'string', default: '5' }, repeat: { type: 'string', default: '10' }, json: { type: 'string' }
    }
  });
  const src = positionals[0] ?? '';
  const accounts = Number(o.accounts), think = Number(o.think), repeat = Number(o.repeat), levels = o.levels!.split(',').map((l) => l.split(':').map(Number))
    .map(([users, secs]) => ({ users, secs: secs ?? levelSeconds(users, think) }));
  if (!existsSync(join(src, 'users', '1', 'account.db'))) throw new Error('usage: load-test.ts <folder with shared.db and users/1/account.db>');
  if (![accounts, think, repeat, ...levels.flatMap((l) => [l.users, l.secs])].every((n) => n > 0) || levels.some((l) => l.users > accounts)) throw new Error('bad numbers: every level needs that many --accounts');
  if (!existsSync('build/index.js')) throw new Error('no build/: run npm run build first');

  const dir = mkdtempSync(join(tmpdir(), 'bt-load-'));
  let server: ChildProcess | undefined;
  const cleanup = () => { server?.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }); };
  process.on('exit', cleanup);
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => process.exit(130));

  seedFirst(src, dir);
  const db = new DatabaseSync(join(dir, 'users', '1', 'account.db'), { readOnly: true });
  const { slug } = db.prepare(`SELECT c.slug FROM coffees c JOIN beanconqueror_beans b ON b.coffee_id = c.id ORDER BY c.id DESC LIMIT 1`).get() as { slug: string };
  const { year } = db.prepare(`SELECT max(substr(bc_created_at, 1, 4)) year FROM beanconqueror_brews`).get() as { year: string };
  const { brews } = db.prepare(`SELECT count(*) brews FROM beanconqueror_brews`).get() as { brews: number };
  db.close();
  const pages: Record<string, string> = {
    stats: '/stats', leaderboards: '/stats?tab=leaderboards', records: '/stats?tab=records', coffees: '/coffees', coffee: `/coffees/${slug}`,
    recaps: '/stats?tab=recaps', recap: `/recaps/${year}?preview=1`, gear: '/gear', 'on deck': '/on-deck'
  };

  let port = 0, pid = 0, log = '';
  // Boots the server; resolves once its background jobs (image queue, pour readings) leave a quiet second.
  const boot = async (): Promise<{ firstAnswerS: number; quietS: number; rssMb: number }> => {
    port = await freePort();
    const started = performance.now(), since = () => r1((performance.now() - started) / 1000);
    const child = server = spawn(process.execPath, ['build/index.js'], {
      env: { PATH: process.env.PATH, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), DATA_DIR: dir, TOTP_KEY: '0'.repeat(64), SESSION_SECRET: 'load-test' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (log = (log + d).slice(-4000)));
    pid = child.pid!;
    while (!(await fetch(`http://127.0.0.1:${port}/robots.txt`).then((r) => r.ok, () => false))) {
      if (child.exitCode !== null) throw new Error(`server exited:\n${log}`);
      if (since() > 300) throw new Error(`server not up after 5 min:\n${log}`);
      await sleep(100);
    }
    const firstAnswerS = since();
    for (let last = usage(pid).cpu; since() < 600; ) {
      await sleep(1000);
      const { cpu } = usage(pid);
      if (cpu - last < 0.05) break;
      last = cpu;
    }
    return { firstAnswerS, quietS: since(), rssMb: Math.round(usage(pid).rss) };
  };
  // Kit 3 answers a client-side page change with __data.json; a first visit gets the full HTML.
  const open = async (id: number, path: string, data: boolean): Promise<number> => {
    const [p, q] = path.split('?');
    const url = `http://127.0.0.1:${port}/users/${name(id)}${p}${data ? '/__data.json' : ''}${q ? `?${q}` : ''}`;
    const t = performance.now();
    const res = await fetch(url, { headers: { cookie: `bt_session=${token(id)}`, accept: data ? '*/*' : 'text/html' }, redirect: 'manual' });
    size = (await res.arrayBuffer()).byteLength;
    if (res.status !== 200) throw new Error(`${path}: HTTP ${res.status} ${res.headers.get('location') ?? ''}`);
    return performance.now() - t;
  };
  let size = 0;

  // First boot, one account: the one-time upgrade of an older copy runs here instead of once per clone, and a bad page fails early.
  const upgrade = await boot();
  for (const path of Object.values(pages)) await open(1, path, true);
  const first = server!;
  await new Promise((ok) => { first.once('exit', ok); first.kill('SIGTERM'); });
  cloneAccounts(dir, accounts);
  const bootStats = await boot();
  const out = {
    machine: `${cpus()[0]?.model || process.arch} x${cpus().length}, ${Math.round(totalmem() / 2 ** 30)} GB`, node: process.version, accounts, brews,
    upgrade, boot: bootStats,
    pages: [] as object[], levels: [] as object[], peakRssMb: 0
  };
  console.log(`${out.machine}, node ${out.node}, ${accounts} accounts of ${brews} brews`);
  console.log('boot, 1 account incl. upgrade', upgrade, `\nboot, ${accounts} accounts`, bootStats);

  // One visitor, one request at a time (the "1 user" figure).
  for (const [page, path] of Object.entries(pages)) {
    const row: Record<string, number | string> = { page };
    for (const data of [false, true]) {
      const ms: number[] = [];
      for (let i = -3; i < repeat; i++) { const t = await open(1, path, data); if (i >= 0) ms.push(t); }
      const k = data ? 'data' : 'html';
      row[`${k} p50`] = r1(percentile(ms, 50)); row[`${k} max`] = r1(Math.max(...ms)); row[`${k} KB`] = Math.round(size / 1024);
    }
    out.pages.push(row);
  }
  console.table(out.pages);

  // Open the page on a schedule, not after the last answer, so a slow server can't slow the visitors down and hide its queue.
  const paths = Object.values(pages);
  for (const { users, secs } of levels) {
    const ms: number[] = [], stats: number[] = [], other: number[] = [], waiting: Promise<void>[] = [];
    let errors = 0, firstError = '';
    const before = usage(pid).cpu, t0 = performance.now();
    for (let at = 0, n = 0; ; n++) {
      at += (-Math.log(1 - Math.random()) * think * 1000) / users;
      if (at > secs * 1000) break;
      await sleep(Math.max(0, t0 + at - performance.now()));
      const id = 1 + (n % users), path = paths[Math.floor(Math.random() * paths.length)];
      // One open in four is a first visit or reload (HTML), the rest are page changes.
      waiting.push(open(id, path, Math.random() >= 0.25).then((t) => { ms.push(t); (path.startsWith('/stats') ? stats : other).push(t); }, (e) => { errors++; firstError ||= String(e); }));
    }
    await Promise.all(waiting);
    const wall = (performance.now() - t0) / 1000, u = usage(pid);
    out.levels.push({ users, seconds: r1(wall), opens: ms.length, 'p50 ms': r1(percentile(ms, 50)), 'p95 ms': r1(percentile(ms, 95)), 'stats p95': r1(percentile(stats, 95)), 'other p95': r1(percentile(other, 95)), 'max ms': r1(Math.max(...ms)),
      'cpu %': Math.round((100 * (u.cpu - before)) / wall), 'rss MB': Math.round(u.rss), errors, ...(firstError && { firstError }) });
    out.peakRssMb = Math.max(out.peakRssMb, Math.round(u.rss));
  }
  console.table(out.levels);
  if (o.json) writeFileSync(o.json, JSON.stringify(out, null, 2));
}

if (import.meta.filename === process.argv[1])
  main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
