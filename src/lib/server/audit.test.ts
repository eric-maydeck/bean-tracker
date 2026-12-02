import { describe, it, expect, beforeEach } from 'vitest';
import { getSharedDb, resetSharedDbForTests } from './sharedDb.ts';
import { logAudit, listAudit, redactAudit, auditName, auditCsv } from './audit.ts';

beforeEach(() => resetSharedDbForTests());

const raw = () => getSharedDb().prepare(`SELECT * FROM audit_log ORDER BY id`).all();

describe('audit', () => {
  it('stores names in the name columns and detail as JSON', () => {
    const db = getSharedDb();
    logAudit(db, { actor: { id: 1, username: 'admin' }, account: { id: 2, username: 'deleted' }, action: 'role', detail: { to: 'admin', n: 2 }, at: 5 });
    expect(raw()).toEqual([
      { id: 1, at: 5, actor_id: 1, actor_name: 'admin', account_id: 2, account_name: 'deleted', action: 'role', detail: '{"to":"admin","n":2}' }
    ]);
    logAudit(db, { actor: null, action: 'signup_mode' });
    expect(raw()[1]).toMatchObject({ actor_id: null, actor_name: null, account_id: null, detail: '{}' });
  });

  it("redaction nulls only that account's names, leaving other rows and every detail untouched", () => {
    const db = getSharedDb();
    const a = { id: 1, username: 'admin' }, d = { id: 2, username: 'deleted' }, c = { id: 3, username: 'carol' };
    logAudit(db, { actor: a, account: d, action: 'role', detail: { to: 'admin' } });
    logAudit(db, { actor: d, account: c, action: 'disable', detail: { who: 'deleted' } });
    logAudit(db, { actor: c, account: a, action: 'enable' });
    const details = raw().map((r) => r.detail);
    redactAudit(db, 1);
    const rows = raw();
    expect(rows.map((r) => r.detail)).toEqual(details);
    expect(rows.map((r) => [r.actor_name, r.account_name])).toEqual([[null, 'deleted'], ['deleted', 'carol'], ['carol', null]]);
    expect(rows.map((r) => [r.actor_id, r.account_id])).toEqual([[1, 2], [2, 3], [3, 1]]);
  });

  it('listAudit is newest first and pages by before (an id)', () => {
    const db = getSharedDb();
    for (let i = 1; i <= 5; i++) logAudit(db, { actor: { id: 1, username: 'o' }, account: { id: i % 2, username: 'x' }, action: 'view_as_start', at: i });
    expect(listAudit(db, { limit: 2 }).map((e) => e.id)).toEqual([5, 4]);
    expect(listAudit(db, { before: 4, limit: 2 }).map((e) => e.id)).toEqual([3, 2]);
    expect(listAudit(db, { accountId: 1 }).map((e) => e.id)).toEqual([5, 3, 1]);
    expect(listAudit(db, {})[0]).toMatchObject({ actorId: 1, actorName: 'o', accountName: 'x', detail: {} });
  });

  it('auditName falls back to deleted account or the system', () => {
    expect(auditName(1, 'bob')).toBe('bob');
    expect(auditName(7, null)).toBe('deleted account #7');
    expect(auditName(null, null)).toBe('the system');
  });
});

describe('auditCsv', () => {
  it('quotes commas and quotes, and defuses a name that starts like a formula', () => {
    resetSharedDbForTests();
    const db = getSharedDb();
    logAudit(db, { actor: { id: 1, username: '=SUM(A1)' }, account: { id: 2, username: '-cmd' }, action: 'limits', detail: { size_limit_mb: 500, search_cap: 3 } });
    logAudit(db, { actor: { id: 3, username: 'a,"b"' }, action: 'audit_export', detail: { scope: 'all' } });
    const [head, second, first] = auditCsv(listAudit(db, {})).split('\r\n');
    expect(head).toBe('when,actor_id,actor_name,account_id,account_name,action,detail');
    expect(second).toMatch(/,3,"a,""b""",,,audit_export,Scope: All$/);
    expect(first).toMatch(/,1,'=SUM\(A1\),2,'-cmd,limits,Size limit \(MB\): 500 · Searches a month: 3$/);
  });
});
