import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { getSharedDb, setSetting, type Role } from './sharedDb.ts';

export type { Role };
export type Account = {
  id: number;
  username: string;
  displayName: string | null;
  role: Role;
  status: 'active' | 'disabled';
  discordId: string | null;
  passwordHash: string | null;
  totpSecret: string | null;
  totpLastStep: number | null;
  uploadKeyHash: string | null;
  helpUntil: number | null;
  visibility: 'public' | 'private';
  publicSections: string;
  deletedAt: number | null;
  purgedAt: number | null;
  sizeLimitMb: number;
  searchCap: number;
  createdAt: number;
  lastActiveAt: number | null;
};

// Every top-level route folder (scripts/conventions.test.ts enforces it) plus the fixed names.
export const RESERVED_USERNAMES: readonly string[] = [
  'account', 'admin', 'administrator', 'api', 'coffees', 'csp-report', 'gear', 'help', 'img', 'insights', 'invite',
  'login', 'logout', 'on-deck', 'owner', 'pick', 'privacy', 'recaps', 'recipes', 'reset', 'root', 'shots', 'signup', 'stats',
  'subscriptions', 'support', 'users', 'view-as', 'water'
];

/** The name's holder (an account that renamed away from it), or null. */
export const heldBy = (db: DatabaseSync, name: string) =>
  (db.prepare(`SELECT account_id FROM held_usernames WHERE name = ?`).get(name.toLowerCase()) as { account_id: number } | undefined)?.account_id ?? null;

/** `self`: the account asking, who may take back a name it holds. */
export function usernameProblem(name: string, self?: number, db: DatabaseSync = getSharedDb()): string | null {
  if (!/^[a-z0-9_-]{3,30}$/.test(name)) return '3 to 30 characters: lowercase letters, numbers, - and _';
  if (RESERVED_USERNAMES.includes(name)) return 'That name is reserved';
  if (findByUsername(db, name)) return 'That name is taken';
  const holder = heldBy(db, name);
  if (holder !== null && holder !== self) return 'That name is taken';
  return null;
}

/** Renames in one transaction: the old name is held for this account (its old links keep redirecting). Returns the problem or null.
 *  `hold: false` (a brand-new account's first name): no cooldown, and the old name is not held. */
export function renameAccount(db: DatabaseSync, id: number, next: string, opts: { hold?: boolean } = {}): string | null {
  const hold = opts.hold ?? true;
  const name = next.trim().toLowerCase();
  const cur = getAccount(db, id);
  if (!cur) return 'No such account';
  if (name === cur.username) return null;
  const problem = usernameProblem(name, id, db);
  if (problem) return problem;
  const RENAME_COOLDOWN_MS = 30 * 86_400_000;
  if (hold && heldBy(db, name) !== id) {
    const last = db.prepare(`SELECT MAX(held_at) AS t FROM held_usernames WHERE account_id = ?`).get(id) as { t: number | null };
    if (last.t !== null && Date.now() - last.t < RENAME_COOLDOWN_MS) return 'You can change your username once every 30 days';
  }
  db.exec('BEGIN');
  try {
    db.prepare(`DELETE FROM held_usernames WHERE name = ?`).run(name); // taking an old name back releases the hold
    if (hold) db.prepare(`INSERT INTO held_usernames (name, account_id, held_at) VALUES (?, ?, ?)`).run(cur.username, id, Date.now());
    db.prepare(`UPDATE accounts SET username = ? WHERE id = ?`).run(name, id);
    if (cur.role === 'owner') setSetting(db, 'owner_username', name);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return null;
}

export function suggestUsername(discordName: string): string {
  const s = discordName.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30);
  return s.length >= 3 ? s : `user${randomBytes(3).toString('hex')}`;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

type Row = Record<string, string | number | null>;
const toAccount = (r: Row | undefined): Account | null =>
  r ? {
    id: r.id as number,
    username: r.username as string,
    displayName: r.display_name as string | null,
    role: r.role as Role,
    status: r.status as Account['status'],
    discordId: r.discord_id as string | null,
    passwordHash: r.password_hash as string | null,
    totpSecret: r.totp_secret as string | null,
    totpLastStep: r.totp_last_step as number | null,
    uploadKeyHash: r.upload_key_hash as string | null,
    helpUntil: r.help_until as number | null,
    visibility: r.visibility as Account['visibility'],
    publicSections: r.public_sections as string,
    deletedAt: r.deleted_at as number | null,
    purgedAt: r.purged_at as number | null,
    sizeLimitMb: r.size_limit_mb as number,
    searchCap: r.search_cap as number,
    createdAt: r.created_at as number,
    lastActiveAt: r.last_active_at as number | null
  } : null;

export const getAccount = (db: DatabaseSync, id: number) =>
  toAccount(db.prepare(`SELECT * FROM accounts WHERE id = ?`).get(id) as Row | undefined);
/** When the account was created (epoch ms). */
export const accountCreatedAt = (db: DatabaseSync, id: number): number =>
  (db.prepare(`SELECT created_at FROM accounts WHERE id = ?`).get(id) as { created_at: number }).created_at;
export const findByUsername = (db: DatabaseSync, name: string) =>
  toAccount(db.prepare(`SELECT * FROM accounts WHERE username = ?`).get(name.toLowerCase()) as Row | undefined);
/** The account with this username, or the one that renamed away from it (old links and Bean Conqueror keep working). */
export function findByUsernameOrHeld(db: DatabaseSync, name: string) {
  const held = heldBy(db, name);
  return findByUsername(db, name) ?? (held === null ? null : getAccount(db, held));
}
export function ownerUsername(db: DatabaseSync): string {
  const r = db.prepare(`SELECT username FROM accounts WHERE role = 'owner'`).get() as { username: string } | undefined;
  if (!r) throw new Error('no owner account');
  return r.username;
}
export const findByDiscordId = (db: DatabaseSync, id: string) =>
  toAccount(db.prepare(`SELECT * FROM accounts WHERE discord_id = ?`).get(id) as Row | undefined);

export function createAccount(
  db: DatabaseSync,
  a: { username: string; displayName?: string | null; role: Role; discordId?: string | null; passwordHash?: string | null }
): Account {
  // Explicit id: one past anything ever used, so a purged account's id (gone with its tombstone) is never reused with its audit history.
  const { id } = db.prepare(
    `SELECT MAX((SELECT COALESCE(MAX(id), 0) FROM accounts), (SELECT COALESCE(MAX(account_id), 0) FROM audit_log), (SELECT COALESCE(MAX(actor_id), 0) FROM audit_log)) + 1 AS id`
  ).get() as { id: number };
  db.prepare(`INSERT INTO accounts (id, username, display_name, role, discord_id, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, a.username.toLowerCase(), a.displayName ?? null, a.role, a.discordId ?? null, a.passwordHash ?? null, Date.now());
  return getAccount(db, id)!;
}

const COLUMNS = {
  displayName: 'display_name', discordId: 'discord_id', passwordHash: 'password_hash', totpSecret: 'totp_secret',
  totpLastStep: 'totp_last_step', uploadKeyHash: 'upload_key_hash', role: 'role', status: 'status', helpUntil: 'help_until',
  deletedAt: 'deleted_at', lastActiveAt: 'last_active_at', purgedAt: 'purged_at', sizeLimitMb: 'size_limit_mb', searchCap: 'search_cap'
} as const;

export function updateAccount(db: DatabaseSync, id: number, patch: Partial<Pick<Account, keyof typeof COLUMNS>>): void {
  const keys = (Object.keys(patch) as (keyof typeof COLUMNS)[]).filter((k) => k in COLUMNS);
  if (!keys.length) return;
  db.prepare(`UPDATE accounts SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`).run(
    ...keys.map((k) => patch[k] ?? null),
    id
  );
}
