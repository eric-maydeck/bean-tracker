// One stored pour reading per Bean Conqueror brew with flow (plan 2026-10-27-pour-reading-recipes).
import type { DatabaseSync } from 'node:sqlite';
import { DETECTOR_VERSION, type PourReading } from '#lib/pours.ts';
import { expandFlow, expandPressure } from './bcFlow';
import { curveFacts } from './shotCurve';
import { brewGroup } from '#lib/insightsUrl.ts';
import { readPours } from './pourDetector';
import { rematchBrews } from './recipes';
import { currentAccount } from './db';
import { brewerType } from './insights/facts';
import { gearOfRow, loadBrewTypeOverrides, loadToolKinds, toolColumns } from './brewGear';
import type { BrewerType } from '#lib/insightsUrl.ts';

interface Row {
  bc_uuid: string;
  weights: string;
  pressure: string | null;
  uploaded_at: string;
  water_g: number | null;
  dose_g: number | null;
  brew_time: string | null;
  style: string | null;
  method: string | null;
  tools: string | null;
  ticked: string | null;
  mtools: string | null;
}

const FROM = `FROM beanconqueror_brew_flows f JOIN beanconqueror_brews b ON b.bc_uuid = f.bc_uuid
  LEFT JOIN beanconqueror_methods m ON m.id = b.preparation_id`;
const COLS = `f.bc_uuid, f.weights, f.pressure, f.uploaded_at, b.water_amount_g water_g, b.ground_coffee_g dose_g, b.brew_time,
  m.preparation_style style, m.name method, m.preparation_tools tools, ${toolColumns()}`;
const STALE = `${FROM} LEFT JOIN brew_pour_readings r ON r.bc_uuid = f.bc_uuid
  WHERE r.bc_uuid IS NULL OR r.detector_version <> ${DETECTOR_VERSION} OR r.flow_uploaded_at <> f.uploaded_at
    OR r.water_g IS NOT b.water_amount_g OR r.dose_g IS NOT b.ground_coffee_g
    OR r.logged_brew_time IS NOT b.brew_time`;

const UPSERT = `INSERT OR REPLACE INTO brew_pour_readings (bc_uuid, detector_version, flow_uploaded_at, water_g,
  dose_g, logged_brew_time, brew_type, structure_key, pattern, pour_count, bloom_count, bloom_hold_s, ratio, ratio_source,
  total_s, drawdown_s, swirl_count, low_confidence, immersion, reading, read_at, curve)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

// A brew's type as read; stored with the reading so a reimport that changes it re-reads (#250).
const typeOf = (db: DatabaseSync) => {
  const kinds = loadToolKinds(db), overrides = loadBrewTypeOverrides(db);
  return (r: Omit<Row, 'bc_uuid' | 'weights' | 'pressure' | 'uploaded_at' | 'water_g' | 'dose_g' | 'brew_time'>): BrewerType => {
    const dripper = gearOfRow(r, kinds, overrides).dripper;
    return brewerType(r.style, dripper ? overrides.get(dripper) : null);
  };
};

// Curve facts for a shot (#190). Never for a pour-over: there the scale sees water poured, not flow in the cup.
function curveOf(r: Row, type: BrewerType): string | null {
  if (brewGroup(type) === 'filter') return null;
  try {
    const { g } = expandFlow({ v: 1, stepMs: 50, w: JSON.parse(r.weights) });
    return JSON.stringify(curveFacts(g, r.pressure ? expandPressure(JSON.parse(r.pressure)) : null));
  } catch (err) {
    console.warn(`shot curve: could not read ${r.bc_uuid}: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

// Espresso shots have no pours to read (spec 186): they take the stored-empty path below.
function store(db: DatabaseSync, r: Row, type: BrewerType): void {
  let x: PourReading | null = null;
  if (type !== 'espresso') {
    try {
      const w = JSON.parse(r.weights);
      if (!Array.isArray(w)) throw new Error('weights is not an array');
      const c = expandFlow({ v: 1, stepMs: 50, w });
      const secs = r.brew_time == null || r.brew_time.trim() === '' ? NaN : Number(r.brew_time);
      x = readPours(c.t, c.g, {
        waterG: r.water_g,
        doseG: r.dose_g,
        brewTimeS: Number.isFinite(secs) ? secs : null
      });
    } catch (err) {
      console.warn(`pour readings: could not read ${r.bc_uuid}: ${err instanceof Error ? err.message : err}`);
    }
  }
  const head = [r.bc_uuid, DETECTOR_VERSION, r.uploaded_at, r.water_g, r.dose_g, r.brew_time, type];
  const now = new Date().toISOString();
  const curve = curveOf(r, type);
  if (!x) {
    // stored empty so it isn't stale again next boot
    db.prepare(UPSERT).run(...head, null, '', 0, 0, null, null, null, null, null, 0, 1, 0, '{}', now, curve);
    return;
  }
  db.prepare(UPSERT).run(
    ...head, x.structureKey, x.pattern, x.pours.length, x.bloomCount, x.bloomHoldS, x.ratio, x.ratioSource,
    x.totalS, x.drawdownS, x.swirls.length, x.lowConfidence ? 1 : 0, x.immersion ? 1 : 0, JSON.stringify(x),
    now, curve
  );
}

/** Reads and upserts one brew; false while its brew row or flow is missing. */
export function readBrew(db: DatabaseSync, bcUuid: string): boolean {
  const row = db.prepare(`SELECT ${COLS} ${FROM} WHERE f.bc_uuid = ?`).get(bcUuid) as Row | undefined;
  if (!row) return false;
  store(db, row, typeOf(db)(row));
  const brew = db.prepare(`SELECT id FROM beanconqueror_brews WHERE bc_uuid = ?`).get(bcUuid) as { id: number } | undefined;
  if (brew) rematchBrews(db, [brew.id]);
  return true;
}

/** Reads up to `limit` stale brews in one transaction (-1 = all); returns how many. */
export function readStale(db: DatabaseSync, limit = 25): number {
  const rows = db.prepare(`SELECT ${COLS} ${STALE} LIMIT ?`).all(limit) as unknown as Row[];
  if (!rows.length) return 0;
  db.exec('BEGIN');
  try {
    const type = typeOf(db);
    for (const r of rows) store(db, r, type(r));
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return rows.length;
}

// Run flags per account (a run reads that account's rows); key 0 = no request (tests, scripts).
const runs = new Map<number, { running: Promise<number> | null; again: boolean }>(); // per-account

export function queueReadings(db: DatabaseSync): Promise<number> {
  const key = currentAccount()?.id ?? 0;
  let st = runs.get(key);
  if (!st) runs.set(key, st = { running: null, again: false });
  const state = st;
  if (state.running) {
    state.again = true;
    return state.running;
  }
  state.running = (async () => {
    const t0 = Date.now();
    let total = 0;
    do {
      state.again = false;
      dropRetyped(db);
      for (let n; (n = readStale(db)) > 0; ) {
        total += n;
        await new Promise((r) => setImmediate(r));
      }
    } while (state.again);
    rematchBrews(db); // an import can change notes without changing a reading
    if (total) console.log(`pour readings: ${total} read in ${Date.now() - t0} ms`);
    return total;
  })().finally(() => (state.running = null));
  return state.running;
}

/** Drops readings taken under another brew type (a reimport restyled the method, the brew moved, or an override changed). */
export function dropRetyped(db: DatabaseSync): void {
  const type = typeOf(db);
  const rows = db.prepare(`SELECT r.bc_uuid, r.brew_type stored, m.preparation_style style, m.name method,
    m.preparation_tools tools, ${toolColumns()} FROM brew_pour_readings r JOIN beanconqueror_brews b ON b.bc_uuid = r.bc_uuid
    LEFT JOIN beanconqueror_methods m ON m.id = b.preparation_id`).all() as unknown as (Row & { stored: string | null })[];
  const del = db.prepare(`DELETE FROM brew_pour_readings WHERE bc_uuid = ?`);
  // ponytail: type is computed in JS (gear has no SQL form), so every run scans all readings; fine at one account's brew count
  for (const r of rows) if (type(r) !== r.stored) del.run(r.bc_uuid);
}
