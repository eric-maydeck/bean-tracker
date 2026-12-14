import type { DatabaseSync } from 'node:sqlite';
import type { SubscriptionRow } from '../types';
import type { SubscriptionOption } from '../planBagCost';

export interface NewSubscriptionInput {
  roaster_service: string;
  subscription_name: string | null;
  price: number | null;
  bag_count: number | null;
  amount_per_bag_g: number | null;
  renewal_day: number | null;
  subscription_url?: string | null;
  paused?: number;
}

export function getSubscriptions(db: DatabaseSync): SubscriptionRow[] {
  return db
    .prepare(`SELECT * FROM subscriptions ORDER BY roaster_service COLLATE NOCASE ASC`)
    .all() as unknown as SubscriptionRow[];
}

// "H&S · Roaster's Choice · 2x250g (paused)": roaster first so plans group, then size.
export function subscriptionLabel(s: SubscriptionRow): string {
  const b = s.bag_count, g = s.amount_per_bag_g;
  const size = b && g ? `${b}x${g}g` : b ? `${b} bag${b === 1 ? '' : 's'}` : g ? `${g}g` : null;
  return [s.roaster_service, s.subscription_name, size].filter(Boolean).join(' · ') + (s.paused ? ' (paused)' : '');
}

// The coffee form's Subscription select options (admins only; callers pass [] otherwise).
export function getSubscriptionOptions(db: DatabaseSync): SubscriptionOption[] {
  return getSubscriptions(db).map((s) => ({
    id: s.id,
    label: subscriptionLabel(s),
    paused: !!s.paused,
    price: s.price,
    bag_count: s.bag_count,
    amount_per_bag_g: s.amount_per_bag_g
  }));
}

// The coffee page's Subscription stat: its plan's label, null when not a sub bag.
export function subscriptionOf(db: DatabaseSync, id: number | null): string | null {
  const s = id === null ? undefined : getSubscriptionById(db, id);
  return s ? subscriptionLabel(s) : null;
}

export function getSubscriptionById(db: DatabaseSync, id: number): SubscriptionRow | undefined {
  return db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(id) as SubscriptionRow | undefined;
}

export function createSubscription(db: DatabaseSync, input: NewSubscriptionInput): number {
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO subscriptions
        (roaster_service, subscription_name, price, bag_count, amount_per_bag_g, renewal_day, subscription_url, paused, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.roaster_service,
      input.subscription_name,
      input.price,
      input.bag_count,
      input.amount_per_bag_g,
      input.renewal_day,
      input.subscription_url ?? null,
      input.paused ?? 0,
      now
    );
  return Number(result.lastInsertRowid);
}

export function updateSubscription(db: DatabaseSync, id: number, input: NewSubscriptionInput): void {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE subscriptions SET roaster_service = ?, subscription_name = ?, price = ?, bag_count = ?,
      amount_per_bag_g = ?, renewal_day = ?, subscription_url = ?, paused = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    input.roaster_service,
    input.subscription_name,
    input.price,
    input.bag_count,
    input.amount_per_bag_g,
    input.renewal_day,
    input.subscription_url ?? null,
    input.paused ?? 0,
    now,
    id
  );
}

export function deleteSubscription(db: DatabaseSync, id: number): void {
  db.prepare(`DELETE FROM subscriptions WHERE id = ?`).run(id);
}

export function withTotalGrams(
  sub: Omit<SubscriptionRow, 'id'> & { id?: number }
): SubscriptionRow & { total_grams: number | null } {
  const total_grams =
    sub.bag_count != null && sub.amount_per_bag_g != null ? sub.bag_count * sub.amount_per_bag_g : null;
  return { ...sub, id: sub.id ?? 0, total_grams };
}

function daysInMonth(year: number, monthIndex0: number): number {
  // Day 0 of the following month is the last day of this one.
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

function clampedUTCDate(year: number, monthIndex0: number, day: number): Date {
  const clampedDay = Math.min(day, daysInMonth(year, monthIndex0));
  return new Date(Date.UTC(year, monthIndex0, clampedDay));
}

// Renewal day (1-31) is a day-of-month, not a stored date, so "next renewal"
// always has to be computed relative to "today." If today's day-of-month has
// already passed the renewal day, the next renewal is next month; otherwise
// it's this month. A renewal day past the end of a shorter month (e.g. 31 in
// February) clamps to that month's actual last day.
export function computeNextRenewalDate(renewalDay: number | null, today: Date): string | null {
  if (renewalDay == null) return null;
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  const todayDay = today.getUTCDate();
  const candidate =
    todayDay <= renewalDay ? clampedUTCDate(year, month, renewalDay) : clampedUTCDate(year, month + 1, renewalDay);
  return candidate.toISOString().slice(0, 10);
}

export function withNextRenewalDate<T extends { renewal_day: number | null }>(
  sub: T,
  today: Date
): T & { next_renewal_date: string | null } {
  return { ...sub, next_renewal_date: computeNextRenewalDate(sub.renewal_day, today) };
}

export interface SubscriptionUrlFix {
  id: number;
  roaster_service: string;
  url: string;
}

// The live subscriptions' pages (user, 2026-10-08), for Fill from page.
export const SUBSCRIPTION_URLS_2026_10_08: SubscriptionUrlFix[] = [
  { id: 1, roaster_service: 'Airworks', url: 'https://airworkscoffee.com/products/ultralight-sub' },
  { id: 2, roaster_service: 'H&S Coffee Roasters', url: 'https://hscoffeeroasters.com/products/roasters-choice-subscription' },
  { id: 3, roaster_service: 'Shoebox Coffee Roaster', url: 'https://shoebox.coffee/products/shoebox-monthly-subscription' },
  { id: 4, roaster_service: 'norml', url: 'https://normlppl.coffee/products/norml-subscription' },
  { id: 5, roaster_service: 'Scenery', url: 'https://scenery.coffee/products/light-sub' },
  { id: 6, roaster_service: 'Ceto', url: 'https://ceto.coffee/products/lil-bit-of-everything-subscription-x1-20gx4-copy' }
];

// One-time boot batch (db.ts): sets a URL only on the row with that id AND
// roaster_service (test/seed DBs reuse low ids) whose URL is still empty;
// anything else is skipped. Then the marker stops a re-run. No marker while
// the table is empty, like applyCoffeeFixes.
export function applySubscriptionUrls(
  db: DatabaseSync,
  fixes: SubscriptionUrlFix[],
  marker: string
): { applied: number; skipped: number } | null {
  if (!db.prepare(`SELECT 1 FROM subscriptions LIMIT 1`).get()) return null;
  if (db.prepare(`SELECT 1 FROM app_meta WHERE key = ?`).get(marker)) return null;
  const set = db.prepare(
    `UPDATE subscriptions SET subscription_url = ?
     WHERE id = ? AND roaster_service = ? AND (subscription_url IS NULL OR subscription_url = '')`
  );
  let applied = 0;
  db.exec('BEGIN');
  try {
    for (const f of fixes) applied += Number(set.run(f.url, f.id, f.roaster_service).changes);
    db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?)`).run(marker, new Date().toISOString());
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  console.log(`subscription urls (${marker}): applied ${applied}, skipped ${fixes.length - applied}`);
  return { applied, skipped: fixes.length - applied };
}
