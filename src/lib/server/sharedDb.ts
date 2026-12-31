import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, rmSync } from 'node:fs';
import { sharedTablesSchema, sharedFactsSchema } from './schema.ts';
import { seedTrustedHostsOnce } from './trustedHosts.ts';
import { dirname, join } from 'node:path';

// Where the account folders and shared.db live.
export const dataDir = (): string => process.env.DATA_DIR || 'data';

// Timestamps are epoch milliseconds (INTEGER).
const schema = `
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'user')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  discord_id TEXT UNIQUE,
  password_hash TEXT,
  totp_secret TEXT,
  totp_last_step INTEGER,
  upload_key_hash TEXT,
  created_at INTEGER NOT NULL,
  last_active_at INTEGER
);
CREATE TABLE IF NOT EXISTS recovery_codes (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS recovery_codes_account ON recovery_codes(account_id);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY,
  token_hash TEXT UNIQUE NOT NULL,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('password', 'discord', 'reset', 'invite')),
  ip TEXT,
  location TEXT,
  user_agent TEXT,
  needs_totp_setup INTEGER NOT NULL DEFAULT 0,
  acting_as INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  needs_password_change INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
CREATE TABLE IF NOT EXISTS trusted_devices (
  token_hash TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS links (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('invite', 'reset')),
  account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('owner', 'admin', 'user')),
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  actor_id INTEGER,
  actor_name TEXT,
  account_id INTEGER,
  account_name TEXT,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS audit_log_account ON audit_log(account_id);
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log(at);
CREATE TABLE IF NOT EXISTS held_usernames (
  name TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  held_at INTEGER NOT NULL
);
`;

export type Role = 'owner' | 'admin' | 'user';
type SettingKey = 'signup_mode' | 'discord_guild_id' | 'owner_username' | 'last_deployed' | 'paths_rewritten' | 'owner_public_set';

export function getSetting(db: DatabaseSync, key: SettingKey): string | null {
  const row = db.prepare(`SELECT value FROM site_settings WHERE key = ?`).get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(db: DatabaseSync, key: SettingKey, value: string): void {
  db.prepare(`INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
}

export function signupMode(db: DatabaseSync): 'invite' | 'discord_server' | 'open' {
  const v = getSetting(db, 'signup_mode');
  return v === 'discord_server' || v === 'open' ? v : 'invite';
}

export function bootstrapOwner(db: DatabaseSync, env: Record<string, string | undefined> = process.env): void {
  const { ADMIN_PASSWORD_HASH: hash, OWNER_USERNAME: name } = env;
  if (!hash || !name || db.prepare(`SELECT 1 FROM accounts WHERE role = 'owner'`).get()) return;
  const username = name.toLowerCase();
  db.prepare(`INSERT INTO accounts (username, role, password_hash, created_at) VALUES (?, 'owner', ?, ?)`).run(username, hash, Date.now());
  setSetting(db, 'owner_username', username);
}

/** Once: the owner goes Public with every section (the column default), so the live site looks as it did before visibility existed. */
export function publishOwnerOnce(db: DatabaseSync): void {
  if (getSetting(db, 'owner_public_set')) return;
  if (db.prepare(`UPDATE accounts SET visibility = 'public' WHERE role = 'owner'`).run().changes) setSetting(db, 'owner_public_set', '1');
}

/** Boot-time checks (hooks init): fail loudly rather than serve a site nobody can sign in to or whose TOTP secrets can't be sealed. */
export function checkBootConfig(db: DatabaseSync, env: Record<string, string | undefined> = process.env): void {
  if (env.DB_PATH) throw new Error('DB_PATH is no longer used: set DATA_DIR (the folder that holds shared.db and users/)');
  if (!/^[0-9a-f]{64}$/i.test(env.TOTP_KEY ?? '')) throw new Error('TOTP_KEY must be 64 hex characters');
  if (db.prepare(`SELECT 1 FROM accounts WHERE role = 'owner'`).get()) return;
  for (const k of ['OWNER_USERNAME', 'ADMIN_PASSWORD_HASH']) if (!env[k]) throw new Error(`No owner account yet: set ${k}`);
}

let singleton: DatabaseSync | undefined;
let singletonPath = '';

export function getSharedDb(): DatabaseSync {
  if (singleton) return singleton;
  const path = join(dataDir(), 'shared.db');
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA foreign_keys = ON`);
  db.exec(`PRAGMA busy_timeout = 5000`);
  db.exec(schema);
  db.exec(sharedTablesSchema);
  db.exec(sharedFactsSchema);
  // dev DBs created before this column existed
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'needs_totp_setup'`).get())
    db.exec(`ALTER TABLE sessions ADD COLUMN needs_totp_setup INTEGER NOT NULL DEFAULT 0`);
  // View as (#156): the account an admin is acting as in this session.
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'acting_as'`).get())
    db.exec(`ALTER TABLE sessions ADD COLUMN acting_as INTEGER REFERENCES accounts(id) ON DELETE SET NULL`);
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'needs_password_change'`).get())
    db.exec(`ALTER TABLE sessions ADD COLUMN needs_password_change INTEGER NOT NULL DEFAULT 0`);
  // Monthly Tavily search cap per account (tavily.ts).
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('accounts') WHERE name = 'search_cap'`).get())
    db.exec(`ALTER TABLE accounts ADD COLUMN search_cap INTEGER NOT NULL DEFAULT 20`);
  // Per-account visibility (#153): new accounts are Private.
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('accounts') WHERE name = 'visibility'`).get()) {
    db.exec(`BEGIN;
      ALTER TABLE accounts ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private'));
      ALTER TABLE accounts ADD COLUMN public_sections TEXT NOT NULL DEFAULT 'coffees,stats,recaps,recipes,water,gear,pick';
      COMMIT`);
  }
  // Let an admin help (#155): epoch ms until which admins may open the account; past it counts as off (adminHelp.ts).
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('accounts') WHERE name = 'help_until'`).get())
    db.exec(`ALTER TABLE accounts ADD COLUMN help_until INTEGER`);
  // Admin page (#156): soft delete, purge and the per-account size limit (MB).
  for (const [col, ddl] of [['deleted_at', 'INTEGER'], ['purged_at', 'INTEGER'], ['size_limit_mb', 'INTEGER NOT NULL DEFAULT 250']])
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('accounts') WHERE name = ?`).get(col))
      db.exec(`ALTER TABLE accounts ADD COLUMN ${col} ${ddl}`);
  // Coffee page banner color (computeBanner); NULL rows are refilled by the next fill run.
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('image_fills') WHERE name = 'banner'`).get())
    db.exec(`ALTER TABLE image_fills ADD COLUMN banner TEXT`);
  bootstrapOwner(db);
  publishOwnerOnce(db);
  seedTrustedHostsOnce(db);
  singletonPath = path;
  return (singleton = db);
}

export function resetSharedDbForTests(): void {
  singleton?.close();
  singleton = undefined;
  if (singletonPath) for (const ext of ['', '-wal', '-shm']) rmSync(singletonPath + ext, { force: true });
  singletonPath = '';
}
