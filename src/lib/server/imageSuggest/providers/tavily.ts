// Tavily web search (spec "Server" and "Tavily budget"). Free plan: 1,500
// credits a month; basic depth costs 1. Calls are counted in search_usage.
import type { DatabaseSync } from 'node:sqlite';
import { loadSiteConfig } from '../../siteConfig';
import { getDb, currentAccountId, isOwner } from '../../db';
import { getSharedDb } from '../../sharedDb';
import type { CandidatePage, Provider, SuggestQuery } from '../types';

const ENDPOINT = 'https://api.tavily.com/search';
const WINDOW_MS = 31 * 86_400_000; // rolling, so it holds whatever day the billing month starts
export const BUDGET_NOTE = 'tavily monthly budget used';
export const ACCOUNT_CAP_NOTE = 'your monthly search allowance is used up';
const DEFAULT_ACCOUNT_CAP = 20;
const REASONS: Record<number, string> = { 401: 'bad API key', 429: 'rate limited', 432: 'monthly limit reached' };

const limit = () => loadSiteConfig().tavily.monthlyLimit ?? 1400;
const windowStart = (now: Date) => new Date(now.getTime() - WINDOW_MS).toISOString();

export function tavilyCallsInWindow(db: DatabaseSync, now = new Date(), accountId?: number): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM search_usage WHERE provider = 'tavily' AND at > ?${accountId === undefined ? '' : ' AND account_id = ?'}`)
    .get(...(accountId === undefined ? [windowStart(now)] : [windowStart(now), accountId])) as { n: number };
  return Number(row.n);
}

export function recordTavilyCall(now = new Date()): void {
  const db = getSharedDb();
  db.prepare(`DELETE FROM search_usage WHERE at <= ?`).run(windowStart(now));
  db.prepare(`INSERT INTO search_usage (provider, at, account_id) VALUES ('tavily', ?, ?)`).run(now.toISOString(), currentAccountId());
}

// true, or the note saying which cap is hit: the shared monthly limit first, then (non-owners) the account's own.
function budgetNote(now: Date): true | string {
  const db = getSharedDb();
  if (tavilyCallsInWindow(db, now) >= limit()) return BUDGET_NOTE;
  const id = currentAccountId();
  if (isOwner(id)) return true;
  const cap = (db.prepare(`SELECT search_cap AS cap FROM accounts WHERE id = ?`).get(id) as { cap: number | null } | undefined)?.cap ?? DEFAULT_ACCOUNT_CAP;
  return tavilyCallsInWindow(db, now, id) >= cap ? ACCOUNT_CAP_NOTE : true;
}

export function tavilyAvailable(now = new Date()): boolean | string {
  return process.env.TAVILY_API_KEY ? budgetNote(now) : false;
}

// Fixed host, so plain fetch (like getUsdRates); the result pages go through safeFetch.
async function raw(query: string, domain: string | null, signal: AbortSignal, db: DatabaseSync, now: Date): Promise<{ url: string; title: string; content: string }[]> {
  recordTavilyCall(now); // before the call: a failed call may still cost a credit
  const body: Record<string, unknown> = { query, search_depth: 'basic', max_results: 5 };
  if (domain) body.include_domains = [domain];
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(REASONS[res.status] ?? `HTTP ${res.status}`);
  const data = (await res.json()) as { results?: { url?: unknown; title?: unknown; content?: unknown }[] };
  return (Array.isArray(data.results) ? data.results : []).flatMap((r) =>
    typeof r?.url === 'string' && /^https?:\/\//i.test(r.url)
      ? [{ url: r.url, title: typeof r.title === 'string' && r.title ? r.title : r.url, content: typeof r.content === 'string' ? r.content : '' }]
      : []
  );
}

async function call(query: string, domain: string | null, signal: AbortSignal, db: DatabaseSync, now: Date): Promise<CandidatePage[]> {
  return (await raw(query, domain, signal, db, now)).map(({ url, title }) => ({ url, title, provider: 'tavily' }));
}

// One call (shares the quota count); results carry Tavily's text snippet.
export const searchTavilyText = raw;

// At most 2 calls: the roaster's site first, then the open web if it had nothing.
export async function searchTavily(q: SuggestQuery, signal: AbortSignal, db: DatabaseSync = getDb(), now = new Date()): Promise<CandidatePage[]> {
  const query = `"${q.name}" ${q.roaster} ${q.term ?? 'coffee'}`;
  if (!q.site) return call(query, null, signal, db, now);
  const onSite = await call(query, new URL(q.site).hostname, signal, db, now);
  if (onSite.length || budgetNote(now) !== true) return onSite;
  return call(query, null, signal, db, now);
}

export const tavily: Provider = {
  name: 'tavily',
  available: () => tavilyAvailable(),
  search: (q, signal) => searchTavily(q, signal)
};
