// Owner CLI for accounts. The /admin page covers these tasks; this CLI stays for SSH use. Run: node scripts/accounts.ts <command>
// (on the Pi: docker exec <container> node scripts/accounts.ts <command>).
import { getSharedDb, setSetting } from '../src/lib/server/sharedDb.ts';
import { findByUsername, updateAccount } from '../src/lib/server/accounts.ts';
import { createLink } from '../src/lib/server/links.ts';
import { adminTurnOffMfa } from '../src/lib/server/mfa.ts';
import { loadSiteConfig } from '../src/lib/server/siteConfig.ts';

const USAGE = `usage: accounts.ts invite [--role admin|user] | reset <user> | mode invite|open|discord_server [--guild <id>] | list | disable <user> | enable <user> | role <user> admin|user | mfa-off <user>`;

class Bad extends Error {}
const bad = (m: string): never => {
  throw new Bad(m);
};

export function main(argv: string[], env: Record<string, string | undefined> = process.env): number {
  try {
    run(argv, env);
    return 0;
  } catch (e) {
    if (!(e instanceof Bad)) throw e;
    console.error(e.message);
    return 1;
  }
}

function run(argv: string[], env: Record<string, string | undefined>): void {
  const [cmd, ...rest] = argv;
  const flag = (name: string) => {
    const i = rest.indexOf(name);
    return i < 0 ? undefined : (rest[i + 1] ?? bad(`${name} needs a value`));
  };
  const allowed = cmd === 'invite' ? ['--role'] : cmd === 'mode' ? ['--guild'] : [];
  for (const a of rest) if (a.startsWith('--') && !allowed.includes(a)) bad(`unknown flag ${a}\n${USAGE}`);
  const pos = rest.filter((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'));
  const db = getSharedDb();
  const account = (name = pos[0]) => (name && findByUsername(db, name)) || bad(`no such account: ${name ?? '(missing username)'}`);
  const url = (path: string, token: string) => {
    const domain = loadSiteConfig(env).hosts[0]?.domain ?? bad('config.yaml has no hosts[0].domain');
    return `https://${domain}/${path}/${token}`;
  };

  switch (cmd) {
    case 'invite': {
      const role = flag('--role') ?? 'user';
      if (role !== 'admin' && role !== 'user') bad('role must be admin or user');
      console.log(url('invite', createLink(db, { kind: 'invite', role: role as 'admin' | 'user', createdBy: null })));
      return;
    }
    case 'reset':
      console.log(url('reset', createLink(db, { kind: 'reset', accountId: account().id, createdBy: null })));
      return;
    case 'mode': {
      const m = pos[0];
      if (m !== 'invite' && m !== 'open' && m !== 'discord_server') bad('mode must be invite, open or discord_server');
      const guild = flag('--guild');
      if (m === 'discord_server' && !guild) bad('mode discord_server requires --guild <id>');
      if (guild) setSetting(db, 'discord_guild_id', guild);
      setSetting(db, 'signup_mode', m);
      console.log(`signup mode: ${m}`);
      return;
    }
    case 'list':
      for (const r of db.prepare(`SELECT username, role, status, discord_id, password_hash, last_active_at FROM accounts ORDER BY id`).all() as
        { username: string; role: string; status: string; discord_id: string | null; password_hash: string | null; last_active_at: number | null }[]) {
        const methods = [r.discord_id && 'discord', r.password_hash && 'password'].filter(Boolean).join(',') || '-';
        console.log(`${r.username}\t${r.role}\t${r.status}\t${methods}\t${r.last_active_at ? new Date(r.last_active_at).toISOString() : 'never'}`);
      }
      return;
    case 'disable':
    case 'enable': {
      const a = account();
      if (a.role === 'owner' && cmd === 'disable') bad('the owner cannot be disabled');
      updateAccount(db, a.id, { status: cmd === 'disable' ? 'disabled' : 'active' });
      // Inline (sessions.ts imports SvelteKit modules, which plain node can't load); same SQL as signOutEverywhere.
      if (cmd === 'disable') db.prepare(`DELETE FROM sessions WHERE account_id = ?`).run(a.id);
      console.log(`${a.username}: ${cmd}d`);
      return;
    }
    case 'role': {
      const a = account();
      if (a.role === 'owner') bad('the owner role cannot be changed');
      if (pos[1] !== 'admin' && pos[1] !== 'user') bad('role must be admin or user');
      updateAccount(db, a.id, { role: pos[1] });
      db.prepare(`DELETE FROM sessions WHERE account_id = ?`).run(a.id); // same as disable: a promoted admin meets the TOTP fence on the next sign-in
      console.log(`${a.username}: ${pos[1]}`);
      return;
    }
    case 'mfa-off': {
      const a = account();
      const owner = findOwner();
      if (adminTurnOffMfa(db, owner, a) !== 'ok') bad('not allowed');
      console.log(`${a.username}: two-step sign-in turned off`);
      return;
    }
    default:
      bad(USAGE);
  }

  function findOwner() {
    const r = db.prepare(`SELECT username FROM accounts WHERE role = 'owner'`).get() as { username: string } | undefined;
    return (r && findByUsername(db, r.username)) || bad('no owner account exists yet (set OWNER_USERNAME and ADMIN_PASSWORD_HASH)');
  }
}

if (import.meta.filename === process.argv[1]) process.exit(main(process.argv.slice(2)));
