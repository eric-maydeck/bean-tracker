// src/lib/server/beanConquerorJson.ts
// Bean Conqueror's regular export (Beanconqueror.zip, JSON) → ParsedBeanConquerorData.
import JSZip from 'jszip';
import { STORE_ZONE } from '../localDate.ts';
import { toTen, type BqScale } from '../rating.ts';
import { readScale, type RatingKind } from './bqScales.ts';
import type {
  ParsedBean, ParsedBeanConquerorData, ParsedBeanOrigin, ParsedBrew, ParsedGrinder, ParsedMethod, ParsedWater
} from './beanconqueror';

export interface BeanConquerorJsonFiles {
  main: unknown; // Beanconqueror.json: BEANS, PREPARATION, MILL, WATER, BREWS (first 500)
  brewFiles: unknown[]; // Beanconqueror_Brews_N.json: the remaining brews, any order
  beanFiles: unknown[]; // Beanconqueror_Beans_N.json: bare arrays of the beans past the main file's, any order
}

// The xlsx import stored Bean Conqueror's local wall clock with a 'Z' (its text
// timestamps were parsed as UTC), and stats bucket by date(bc_created_at). Measured on
// the 2026-10-09 export: America/Denver matched every bean and every already-imported
// brew. ponytail: fixed zone; make it a setting if the user ever logs brews elsewhere.
export const BC_TIME_ZONE = STORE_ZONE;
const wallClock = new Intl.DateTimeFormat('en-US', {
  timeZone: BC_TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit'
});

export function bcTimestamp(unixSeconds: number): string {
  const p = Object.fromEntries(wallClock.formatToParts(new Date(unixSeconds * 1000)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}.000Z`;
}

// roastingDate is 'YYYY-MM-DD' or a full ISO instant; the xlsx gave the local date.
export function bcRoastDate(value: unknown): string | null {
  if (typeof value !== 'string' || value === '') return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : bcTimestamp(ms / 1000).slice(0, 10);
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
// Like excelHelpers' cellText: trimmed, '' → null; numbers become text ('150').
const text = (v: unknown): string | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const uuid = (e: Obj) => text(obj(e.config).uuid);
const created = (e: Obj) => {
  const t = num(obj(e.config).unix_timestamp);
  return t == null ? null : bcTimestamp(t);
};
// FILTER → Filter, SINGLE_ORIGIN → Single Origin: the xlsx export's labels.
const label = (v: unknown) =>
  text(v)?.toLowerCase().split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') ?? null;

export function parseBeanConquerorJson(
  files: BeanConquerorJsonFiles,
  overrides: Partial<Record<RatingKind, BqScale>> = {}
): ParsedBeanConquerorData {
  const main = obj(files.main);
  if (!Array.isArray(main.BEANS) || !Array.isArray(main.BREWS)) {
    throw new Error("That file doesn't look like a Bean Conqueror export (no BEANS or BREWS in Beanconqueror.json)");
  }
  const extraBrews = files.brewFiles.flatMap((f) => {
    if (!Array.isArray(f)) throw new Error('A Beanconqueror_Brews file is not a list of brews');
    return list(f);
  });
  const extraBeans = files.beanFiles.flatMap((f) => {
    if (!Array.isArray(f)) throw new Error('A Beanconqueror_Beans file is not a list of beans');
    return list(f);
  });
  const allBeans = [...list(main.BEANS), ...extraBeans];
  const allBrews = [...list(main.BREWS), ...extraBrews];
  const settings = obj(list(main.SETTINGS)[0]);
  const read = (kind: RatingKind, entries: Obj[]) =>
    readScale(settings[`${kind}_rating`], settings[`${kind}_rating_steps`], entries.flatMap((e) => num(e.rating) ?? []));
  const scales = { bean: read('bean', allBeans), brew: read('brew', allBrews) };
  // Stored on 10, from the person's scale if set, else the one read.
  const scaled = (kind: RatingKind) => {
    const { max } = overrides[kind] ?? scales[kind];
    return (v: unknown) => {
      const r = num(v);
      return r == null ? r : Math.min(10, toTen(r, max));
    };
  };
  const beanRating = scaled('bean');
  const brewRating = scaled('brew');

  const beans: ParsedBean[] = [];
  const beanOrigins: ParsedBeanOrigin[] = [];
  for (const b of allBeans) {
    const id = uuid(b);
    const name = text(b.name);
    if (!id || !name) continue;
    beans.push({
      id, name, roaster: text(b.roaster), roastDate: bcRoastDate(b.roastingDate),
      roastType: label(b.bean_roasting_type), degreeOfRoast: num(b.roast_range),
      customDegreeOfRoast: text(b.roast_custom), blend: label(b.beanMix), weightG: num(b.weight),
      cost: num(b.cost), aromatics: text(b.aromatics), cuppingPoints: text(b.cupping_points),
      decaffeinated: b.decaffeinated === true, url: text(b.url), eanArticleNumber: text(b.ean_article_number),
      notes: text(b.note), rating: beanRating(b.rating), bcCreatedAt: created(b), bcUnix: num(obj(b.config).unix_timestamp), bcArchived: b.finished === true,
      frozenGroupId: text(b.frozenGroupId), frozenDate: bcRoastDate(b.frozenDate), unfrozenDate: bcRoastDate(b.unfrozenDate)
    });
    list(b.bean_information).forEach((o, i) => {
      const origin = {
        country: text(o.country), region: text(o.region), farm: text(o.farm), farmer: text(o.farmer),
        elevation: text(o.elevation), variety: text(o.variety), processing: text(o.processing),
        certification: text(o.certification), harvested: text(o.harvest_time), percentage: num(o.percentage) || null
      };
      if (Object.values(origin).some((v) => v != null)) beanOrigins.push({ beanId: id, componentNumber: i + 1, ...origin });
    });
  }

  const toolNames = new Map<string, string>();
  const methodTools = new Map<string, Set<string>>(); // method id → its tool uuids
  const methods: ParsedMethod[] = list(main.PREPARATION).flatMap((m) => {
    const id = uuid(m);
    if (!id) return [];
    const tools = list(m.tools).flatMap((t) => {
      const name = text(t.name);
      const toolId = uuid(t);
      if (name && toolId) toolNames.set(toolId, name);
      return name ? [{ uuid: toolId, name, archived: t.archived === true, createdAt: created(t) }] : [];
    });
    methodTools.set(id, new Set(tools.flatMap((t) => (t.uuid ? [t.uuid] : []))));
    return [{
      id, preparationMethod: text(m.type), name: text(m.name), preparationStyle: text(m.style_type),
      preparationTools: tools.map((t) => t.name).join(', ') || null,
      tools: tools.flatMap((t) => (t.uuid ? [{ ...t, uuid: t.uuid }] : [])), notes: text(m.note), bcArchived: m.finished === true,
      bcCreatedAt: created(m)
    }];
  });

  const grinders: ParsedGrinder[] = list(main.MILL).flatMap((g) => {
    const id = uuid(g);
    return id ? [{ id, name: text(g.name), notes: text(g.note), bcArchived: g.finished === true, bcCreatedAt: created(g), hasAdjustableSpeed: g.has_adjustable_speed === true }] : [];
  });

  // Minerals' *_type is MG_L or UNKNOWN in every real profile: stored as plain mg/L.
  const waters: ParsedWater[] = list(main.WATER).flatMap((w) => {
    const id = uuid(w);
    const name = text(w.name);
    if (!id || !name) return [];
    return [{
      id, name, calcium: num(w.calcium), magnesium: num(w.magnesium), sodium: num(w.sodium),
      potassium: num(w.potassium), chloride: num(w.chloride), sulfate: num(w.sulfate), tds: num(w.tds),
      storedGh: num(w.general_hardness), storedGhType: text(w.general_hardness_type),
      storedKh: num(w.total_alkalinity), storedKhType: text(w.total_alkalinity_type),
      type: text(w.type), note: text(w.note), bcArchived: w.finished === true
    }];
  });

  const beanById = new Map(beans.map((b) => [b.id, b]));
  const methodIds = new Set(methods.map((m) => m.id));
  const millIds = new Set(grinders.map((g) => g.id));
  const known = (ids: Set<string>, v: unknown) => { const id = text(v); return id && ids.has(id) ? id : null; };
  const waterName = new Map(waters.map((w) => [w.id, w.name]));
  const brews: ParsedBrew[] = allBrews.flatMap((br) => {
    const bcUuid = uuid(br);
    const bcCreatedAt = created(br);
    if (!bcUuid || !bcCreatedAt) return [];
    const bean = beanById.get(text(br.bean) ?? '');
    const beanId = bean ? bean.id : null; // unparsed parents would break the FK
    const dose = num(br.grind_weight);
    const waterAmount = num(br.brew_quantity);
    const beverage = num(br.brew_beverage_quantity);
    const tds = num(br.tds);
    const ratioWater = waterAmount || beverage; // espresso logs only the beverage
    const waterId = text(br.water);
    const knownWater = waterId && waterName.has(waterId) ? waterId : null;
    const toolIds = Array.isArray(br.method_of_preparation_tools) ? br.method_of_preparation_tools : [];
    const preparationId = known(methodIds, br.method_of_preparation);
    const own = preparationId ? methodTools.get(preparationId) : undefined;
    return [{
      bcUuid, bcCreatedAt, beanId, preparationId, millId: known(millIds, br.mill),
      grindSetting: text(br.grind_size), groundCoffeeG: dose, brewTemperature: num(br.brew_temperature),
      beanType: bean?.name ?? null, grindSpeedRpm: num(br.mill_speed), grindTime: text(br.mill_timer),
      profile: text(br.pressure_profile),
      preparationTools: toolIds.flatMap((t) => toolNames.get(String(t)) ?? []).join(', ') || null,
      toolUuids: toolIds.map(String).filter((t) => own?.has(t)),
      temperatureTime: text(br.brew_temperature_time), brewTime: text(br.brew_time),
      bloomTime: text(br.coffee_blooming_time), firstDripTime: text(br.coffee_first_drip_time),
      waterAmountG: waterAmount, coffeeType: text(br.coffee_type), coffeeConcentration: text(br.coffee_concentration),
      rating: brewRating(br.rating), notes: text(br.note), beverageQuantity: beverage, tdsPercent: tds,
      extractionYieldPercent: dose && beverage && tds ? (beverage * tds) / dose : 0,
      brewRatio: dose && ratioWater ? `1 / ${(ratioWater / dose).toFixed(2)}` : null,
      beanAgeDays: bean?.roastDate
        ? Math.round((Date.parse(bcCreatedAt.slice(0, 10)) - Date.parse(bean.roastDate)) / 86_400_000)
        : null,
      bcArchived: bean?.bcArchived ?? false,
      water: knownWater ? waterName.get(knownWater)! : null, waterId: knownWater,
      bestBrew: br.best_brew === true, favourite: br.favourite === true, vesselName: text(br.vessel_name),
      hasFlowProfile: text(br.flow_profile) != null
    }];
  });

  return { beans, beanOrigins, methods, grinders, brews, waters, scales };
}

// = the deployment's BODY_SIZE_LIMIT; the regular export is ~140 KB.
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
// The 2026-10-09 export holds 2.5 MB of JSON.
export const MAX_JSON_BYTES = 50 * 1024 * 1024;
// All of a zip kept for Export to BQ, unpacked: photos hardly shrink and flow files about tenfold, so
// this is ten times the upload limit. Its Beanconqueror*.json files stay within MAX_JSON_BYTES.
export const MAX_KEPT_BYTES = 10 * MAX_UPLOAD_BYTES;

export class BeanConquerorZipError extends Error {}

const MAIN_FILE = /(^|\/)Beanconqueror\.json$/;
const BREWS_FILE = /(^|\/)Beanconqueror_Brews_\d+\.json$/;
const BEANS_FILE = /(^|\/)Beanconqueror_Beans_\d+\.json$/;
const INNER_ZIP = /(^|\/)Beanconqueror\.zip$/; // the full export wraps the regular one

async function openZip(data: Uint8Array | ArrayBuffer): Promise<JSZip> {
  try {
    return await JSZip.loadAsync(data);
  } catch {
    throw new BeanConquerorZipError('Could not read that file as a .zip');
  }
}

// The zip's own header size: a cheap pre-check only. A crafted zip can understate it, so `inflate` counts the real bytes.
const declaredSize = (f: JSZip.JSZipObject) =>
  (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;

/**
 * Inflate one entry, failing as soon as the running total in a budget passes its cap (a zip bomb never fills memory).
 * `keep` false: only counts.
 */
function inflate(f: JSZip.JSZipObject, budgets: { left: number }[], keep = true): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    const stream = f.nodeStream('nodebuffer');
    stream
      .on('data', (c: Buffer) => {
        for (const b of budgets) b.left -= c.length;
        if (budgets.some((b) => b.left < 0)) {
          stream.pause();
          reject(new BeanConquerorZipError('That export is too large to import'));
        } else if (keep) chunks.push(c);
      })
      .on('error', () => reject(new BeanConquerorZipError('Could not read that file as a .zip')))
      .on('end', () => resolve(Buffer.concat(chunks)))
      .resume();
  });
}

/** The regular zip inside a full export, or null when this isn't one. */
async function innerZip(zip: JSZip): Promise<Uint8Array | null> {
  const inner = zip.file(INNER_ZIP)[0];
  if (!inner) return null;
  if (declaredSize(inner) > MAX_UPLOAD_BYTES) throw new BeanConquerorZipError('That export is too large to import');
  return inflate(inner, [{ left: MAX_UPLOAD_BYTES }]);
}

/**
 * The bytes to keep: a full export's inner zip, else the input. A main file in a folder is rebuilt at the root,
 * with that folder's Beanconqueror*.json files and their dates. Throws when the zip unpacks to more than `maxBytes`:
 * keeping and exporting it inflate every entry, not only the ones the import read.
 */
export async function regularZip(data: Uint8Array | ArrayBuffer, { maxBytes = MAX_KEPT_BYTES } = {}): Promise<Uint8Array> {
  let bytes = new Uint8Array(data);
  let zip = await openZip(bytes);
  const inner = await innerZip(zip);
  if (inner) zip = await openZip((bytes = new Uint8Array(inner)));
  const all = { left: maxBytes };
  const json = { left: MAX_JSON_BYTES };
  for (const f of Object.values(zip.files)) {
    if (!f.dir) await inflate(f, /(^|\/)Beanconqueror[^/]*\.json$/.test(f.name) ? [all, json] : [all], false);
  }
  const main = zip.file(MAIN_FILE)[0];
  if (!main || zip.file('Beanconqueror.json')) return bytes;
  const dir = main.name.slice(0, -'Beanconqueror.json'.length);
  const out = new JSZip();
  const budget = { left: MAX_JSON_BYTES };
  for (const f of zip.file(/\.json$/)) {
    const name = f.name.slice(dir.length);
    if (f.name.startsWith(dir) && /^Beanconqueror[^/]*\.json$/.test(name)) out.file(name, await inflate(f, [budget]), { date: f.date });
  }
  return out.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function readBeanConquerorZip(
  data: Uint8Array | ArrayBuffer,
  { maxJsonBytes = MAX_JSON_BYTES }: { maxJsonBytes?: number } = {}
): Promise<BeanConquerorJsonFiles> {
  let zip = await openZip(data);
  const inner = await innerZip(zip);
  if (inner) zip = await openZip(inner);
  const mainFile = zip.file(MAIN_FILE)[0];
  if (!mainFile) {
    throw new BeanConquerorZipError("That .zip isn't a Bean Conqueror export (no Beanconqueror.json)");
  }
  const brewFiles = zip.file(BREWS_FILE);
  const beanFiles = zip.file(BEANS_FILE);
  if ([mainFile, ...brewFiles, ...beanFiles].reduce((n, f) => n + declaredSize(f), 0) > maxJsonBytes) {
    throw new BeanConquerorZipError('That export is too large to import');
  }
  const budget = { left: maxJsonBytes };
  const read = async (f: JSZip.JSZipObject): Promise<unknown> => {
    const json = new TextDecoder().decode(await inflate(f, [budget]));
    try {
      return JSON.parse(json);
    } catch {
      throw new BeanConquerorZipError(`${f.name.split('/').pop()} is not valid JSON`);
    }
  };
  return {
    main: await read(mainFile), brewFiles: await Promise.all(brewFiles.map(read)),
    beanFiles: await Promise.all(beanFiles.map(read))
  };
}
