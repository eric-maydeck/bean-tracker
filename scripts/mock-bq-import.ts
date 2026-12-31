// Imports the full mock espresso export into a DB through the real import path (zip reader, parser, importer),
// then stores each flow's weight and pressure curves like BQ's Visualizer upload would. Takes a data dir (DATA_DIR); creates it and the owner account if new (OWNER_USERNAME, ADMIN_PASSWORD_HASH).
// Used by `scripts/preview.sh --mock`. Usage: npx vite-node --config scripts/vite-node.config.mjs scripts/mock-bq-import.ts <data dir>
import { resolve, sep } from 'node:path';
import { getDb, withOwner } from '../src/lib/server/db.ts';
import { importBeanConquerorData } from '../src/lib/server/beanconqueror.ts';
import { parseBeanConquerorJson, readBeanConquerorZip } from '../src/lib/server/beanConquerorJson.ts';
import { FLOW_STEP_MS, compactFlow } from '../src/lib/server/bcFlow.ts';
import { bqScaleOverrides } from '../src/lib/server/bqScales.ts';
import { saveGrinderBurrs } from '../src/lib/server/burrs.ts';
import { mockEspressoExport } from '../src/lib/server/fixtures/beanconqueror/mockEspresso.ts';
import { zipOf } from '../src/lib/server/fixtures/beanconqueror/fixture.ts';

const path = process.argv[2];
const under = (root: string) => !!path && resolve(path).startsWith(resolve(root) + sep); // resolve() so `.preview-data/../x` fails
if (!under('.preview-data') && !under('.ui-test')) {
  console.error('mock-bq-import: data dir must be under .preview-data/ or .ui-test/');
  process.exit(1);
}
const { zipFiles, flowFiles } = mockEspressoExport({ size: 'full' });
process.env.DATA_DIR = path;
const db = withOwner(getDb);
const parsed = parseBeanConquerorJson(await readBeanConquerorZip(await zipOf(zipFiles)), bqScaleOverrides(db));
const changes = importBeanConquerorData(db, parsed);
// The default isn't in a BQ export: one that changed once, so the other sets' ticks are the exceptions.
saveGrinderBurrs(db, 'Pelt 38', {
  sets: ['Ostrel Flat Burr', 'Quillon Sweet Burrs'],
  history: [{ burrs: 'Ostrel Flat Burr', from: null }, { burrs: 'Quillon Sweet Burrs', from: '2025-06-01' }]
});
const insert = db.prepare(`INSERT OR REPLACE INTO beanconqueror_brew_flows (bc_uuid, format, step_ms, points, weights, pressure, uploaded_at) VALUES (?, 1, ${FLOW_STEP_MS}, ?, ?, ?, ?)`);
const now = new Date().toISOString();
let flows = 0;
for (const [name, text] of Object.entries(flowFiles)) {
  const c = compactFlow(JSON.parse(text));
  if (c) { insert.run(name.replace('_flow_profile.json', ''), c.w.length, JSON.stringify(c.w), c.p ? JSON.stringify(c.p) : null, now); flows++; }
}
db.close();
console.log(`mock-bq-import: ${parsed.brews.length} brews, ${parsed.beans.length} beans read, ${flows} flows, into ${path}`, changes);
