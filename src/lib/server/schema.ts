// Per-account tables. The four override tables (roaster_images, roaster_websites, image_copies, gear_details) also exist
// in shared.db (sharedTablesSchema, the owner-curated defaults); an account row overrides the shared one.
import { DEFAULT_ROAST_LEVELS } from '../roastLevels.ts';

// Facts cache (insights/facts.ts): every table that feeds the insights facts bumps facts_version, so any write path
// (imports, edits, scripts, other connections) invalidates the cached facts without touching write code.
const factsVersion = (tables: string[], qual = '') => `
CREATE TABLE IF NOT EXISTS facts_version (id INTEGER PRIMARY KEY CHECK (id = 1), n INTEGER NOT NULL);
INSERT OR IGNORE INTO facts_version (id, n) VALUES (1, 0);
${factsTriggers(tables, qual)}`;
// `main.` for the account schema: unqualified, a trigger on gear_details would resolve to the connection's temp view of it.
export const factsTriggers = (tables: string[], qual = ''): string => tables.flatMap((t) => ['INSERT', 'UPDATE', 'DELETE'].map((op) =>
  `CREATE TRIGGER IF NOT EXISTS ${qual}facts_${t}_${op.toLowerCase()} AFTER ${op} ON ${t} BEGIN UPDATE facts_version SET n = n + 1; END;`)).join('\n');
export const FACT_TABLES = [
  'coffees', 'beanconqueror_beans', 'beanconqueror_methods', 'beanconqueror_method_tools', 'beanconqueror_brew_tools', 'beanconqueror_grinders',
  'beanconqueror_waters', 'beanconqueror_brews', 'brewer_types', 'tool_kinds', 'gear_details', 'gear_disowned', 'grinder_burr_sets', 'grinder_burr_defaults', 'brew_pour_readings', 'recipes', 'brew_recipe_matches', 'app_meta', 'roast_levels'
];

export const schema = `
CREATE TABLE IF NOT EXISTS coffees (
  id INTEGER PRIMARY KEY,
  roaster TEXT NOT NULL,
  coffee_name TEXT NOT NULL,
  origin TEXT,
  -- A copy of the shown level name, kept only so the previous release can run after a rollback: the site reads
  -- roast_degrees (server/roastLevels.ts). Dropping it is a follow-up to #349.
  roast_level TEXT,
  roast_degrees REAL, -- BQ's 0-5 roast scale; NULL = no level
  processing TEXT,
  amount_g REAL,
  cost REAL,
  roast_date TEXT,
  frozen_start_date TEXT,
  frozen_end_date TEXT,
  rest_days_low INTEGER,
  rest_days_high INTEGER,
  image_url TEXT,
  product_url TEXT,
  image_source_url TEXT,
  -- Nullable here (unlike types.ts's non-optional 'slug: string') because SQLite
  -- can't ALTER TABLE ADD COLUMN NOT NULL without a default; the unique index plus
  -- the startup backfill migration are what actually guarantee every row has one.
  slug TEXT,
  opened_date TEXT,
  drank INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'backlog',
  moved_date TEXT,
  decaf INTEGER NOT NULL DEFAULT 0,
  blend INTEGER NOT NULL DEFAULT 0,
  subscription_id INTEGER REFERENCES subscriptions(id) ON DELETE SET NULL,
  producer TEXT,
  farm TEXT,
  variety TEXT,
  region TEXT,
  elevation TEXT,
  harvest_time TEXT,
  certification TEXT,
  tasting_notes TEXT,
  bean_base_id TEXT,
  rating REAL, -- on 10; NULL = unrated
  rating_comment TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Old slugs keep working after a rename (written by updateCoffee). Keyed to
-- coffee_id, not the target slug, so a chain of renames lands on the current
-- one. Old slugs count as taken (slugExists). node:sqlite enforces foreign
-- keys by default, so deleting a coffee cascades here.
CREATE TABLE IF NOT EXISTS slug_redirects (
  old_slug TEXT PRIMARY KEY,
  coffee_id INTEGER NOT NULL REFERENCES coffees(id) ON DELETE CASCADE
);

-- Roaster → default image, set by hand from the coffee form ("Set as roaster
-- default"). A live fallback for coffees with no image of their own (joined in
-- coffees.ts LIST_SELECT), never copied into coffees. NOCASE: "norml" = "Norml".
CREATE TABLE IF NOT EXISTS roaster_images (
  roaster TEXT PRIMARY KEY COLLATE NOCASE,
  image_url TEXT NOT NULL
);

-- Roaster → website origin (https://host), searched by image Suggest.
-- Filled at boot from known product URLs (backfillRoasterWebsites, never
-- overwriting) and by Suggest picks saved from the coffee form.
CREATE TABLE IF NOT EXISTS roaster_websites (
  roaster TEXT PRIMARY KEY COLLATE NOCASE,
  url TEXT NOT NULL
);

-- Our own copy of each displayed image:
-- original URL + kind → content-addressed file under images/<kind>/. Written by
-- server/imageCopies.ts; joined in coffees.ts LIST_SELECT as image_copy.
CREATE TABLE IF NOT EXISTS image_copies (
  url TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('coffees', 'roasters', 'gear')),
  file TEXT NOT NULL,
  PRIMARY KEY (url, kind)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY,
  roaster_service TEXT NOT NULL,
  subscription_name TEXT,
  price REAL,
  bag_count REAL,
  amount_per_bag_g REAL,
  renewal_day INTEGER,
  updated_at TEXT,
  subscription_url TEXT,
  paused INTEGER NOT NULL DEFAULT 0
);

-- Export to BQ (#160): the ticks that differ from their default. field 'new' = the coffee BQ doesn't have.
-- sig = the values the choice was made on (bqExport.ts). Undo (importBatches.ts) doesn't count these as an edit.
CREATE TABLE IF NOT EXISTS bq_export_choices (
  coffee_id INTEGER NOT NULL REFERENCES coffees(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  sig TEXT NOT NULL,
  ticked INTEGER NOT NULL,
  PRIMARY KEY (coffee_id, field)
);

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS user_kv (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,      -- JSON
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'error',
  created_at TEXT NOT NULL,
  read_at TEXT,
  dismissed_at TEXT
);

CREATE TABLE IF NOT EXISTS beanconqueror_beans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  roaster TEXT,
  roast_date TEXT,
  roast_type TEXT,
  degree_of_roast REAL,
  custom_degree_of_roast TEXT,
  blend TEXT,
  weight_g REAL,
  cost REAL,
  aromatics TEXT,
  cupping_points TEXT,
  decaffeinated INTEGER NOT NULL DEFAULT 0,
  url TEXT,
  ean_article_number TEXT,
  notes TEXT,
  rating REAL,
  bc_created_at TEXT,
  bc_archived INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL,
  dismissed_at TEXT,
  coffee_id INTEGER REFERENCES coffees(id) ON DELETE SET NULL,
  frozen_group_id TEXT,
  frozen_date TEXT,
  unfrozen_date TEXT,
  reviewed_at TEXT
);

CREATE TABLE IF NOT EXISTS beanconqueror_bean_origins (
  id INTEGER PRIMARY KEY,
  bean_id TEXT NOT NULL REFERENCES beanconqueror_beans(id),
  component_number INTEGER NOT NULL,
  country TEXT,
  region TEXT,
  farm TEXT,
  farmer TEXT,
  elevation TEXT,
  variety TEXT,
  processing TEXT,
  certification TEXT,
  harvested TEXT,
  percentage REAL,
  UNIQUE(bean_id, component_number)
);

CREATE TABLE IF NOT EXISTS beanconqueror_methods (
  id TEXT PRIMARY KEY,
  preparation_method TEXT,
  name TEXT,
  preparation_style TEXT,
  preparation_tools TEXT,
  notes TEXT,
  bc_archived INTEGER NOT NULL DEFAULT 0,
  bc_created_at TEXT,
  imported_at TEXT NOT NULL
);

-- BQ's per-method tools, one row each (the joined names stay in beanconqueror_methods/brews.preparation_tools).
CREATE TABLE IF NOT EXISTS beanconqueror_method_tools (
  uuid TEXT PRIMARY KEY,
  method_id TEXT NOT NULL REFERENCES beanconqueror_methods(id),
  name TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  bc_created_at TEXT
);

-- The tools a brew ticked; brew_uuid joins beanconqueror_brews.bc_uuid.
CREATE TABLE IF NOT EXISTS beanconqueror_brew_tools (
  brew_uuid TEXT NOT NULL,
  tool_uuid TEXT NOT NULL,
  PRIMARY KEY (brew_uuid, tool_uuid)
);

-- Brew type this account set on a dripper (a BrewerType key); per person, never shared.
CREATE TABLE IF NOT EXISTS brewer_types (
  name TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Gear this account no longer owns; no row = owned. kind is 'tool' for every tool kind. Per person, never shared; BQ imports never touch it.
CREATE TABLE IF NOT EXISTS gear_disowned (
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (kind, name)
);

-- The burr sets a grinder (raw BQ name) holds, in the order saved. Per account, never shared.
CREATE TABLE IF NOT EXISTS grinder_burr_sets (
  grinder TEXT NOT NULL,
  burrs TEXT NOT NULL,
  PRIMARY KEY (grinder, burrs)
);

-- A grinder's dated default: from_date '' = from the beginning, burrs NULL = stock.
CREATE TABLE IF NOT EXISTS grinder_burr_defaults (
  grinder TEXT NOT NULL,
  from_date TEXT NOT NULL DEFAULT '',
  burrs TEXT,
  saved_at TEXT NOT NULL,
  PRIMARY KEY (grinder, from_date)
);

-- Gear kind of a tool name as read (suffix stripped, trimmed).
CREATE TABLE IF NOT EXISTS tool_kinds (
  name TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS beanconqueror_grinders (
  id TEXT PRIMARY KEY,
  name TEXT,
  notes TEXT,
  bc_archived INTEGER NOT NULL DEFAULT 0,
  bc_created_at TEXT,
  imported_at TEXT NOT NULL,
  has_adjustable_speed INTEGER NOT NULL DEFAULT 0
);

-- Bean Conqueror water profiles (JSON import). Minerals in mg/L as Bean
-- Conqueror stores them. stored_gh/stored_kh are its own general_hardness /
-- total_alkalinity (+ unit) and only a cross-check: src/lib/water.ts derives
-- GH/KH from the minerals and that wins.
CREATE TABLE IF NOT EXISTS beanconqueror_waters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  calcium REAL,
  magnesium REAL,
  sodium REAL,
  potassium REAL,
  chloride REAL,
  sulfate REAL,
  tds REAL,
  stored_gh REAL,
  stored_gh_type TEXT,
  stored_kh REAL,
  stored_kh_type TEXT,
  type TEXT,
  note TEXT,
  bc_archived INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL,
  warning_accepted TEXT  -- #204: JSON snapshot of the minerals + stored GH/KH when the no-minerals warning was accepted
);

CREATE TABLE IF NOT EXISTS beanconqueror_brews (
  id INTEGER PRIMARY KEY,
  bc_created_at TEXT NOT NULL,
  bean_id TEXT REFERENCES beanconqueror_beans(id),
  preparation_id TEXT REFERENCES beanconqueror_methods(id),
  mill_id TEXT REFERENCES beanconqueror_grinders(id),
  grind_setting TEXT,
  ground_coffee_g REAL,
  brew_temperature REAL,
  bean_type TEXT,
  grind_speed_rpm REAL,
  grind_time TEXT,
  profile TEXT,
  preparation_tools TEXT,
  temperature_time TEXT,
  brew_time TEXT,
  bloom_time TEXT,
  first_drip_time TEXT,
  water_amount_g REAL,
  coffee_type TEXT,
  coffee_concentration TEXT,
  rating REAL,
  notes TEXT,
  beverage_quantity REAL,
  tds_percent REAL,
  extraction_yield_percent REAL,
  brew_ratio TEXT,
  bean_age_days INTEGER,
  bc_archived INTEGER NOT NULL DEFAULT 0,
  water TEXT,
  water_id TEXT REFERENCES beanconqueror_waters(id),
  best_brew INTEGER NOT NULL DEFAULT 0,
  favourite INTEGER NOT NULL DEFAULT 0,
  vessel_name TEXT,
  has_flow_profile INTEGER NOT NULL DEFAULT 0,
  bc_uuid TEXT,
  imported_at TEXT NOT NULL
);

-- Stored details of a piece of gear seen in the brew data, keyed by kind + the exact brew name. Every spec lives in
-- fields (JSON, keys from lib/gear.ts), so a new field is a one-line change there. image_url joins image_fills and
-- image_copies (kind 'gear') like a coffee's image does.
CREATE TABLE IF NOT EXISTS gear_details (
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '{}',
  image_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (kind, name)
);

-- One compact flow series per Bean Conqueror brew, from BQ's Visualizer upload (plan 2026-10-27-bc-phone-import).
-- No FK: a flow may arrive before the zip import brings its brew; join on bc_uuid.
CREATE TABLE IF NOT EXISTS beanconqueror_brew_flows (
  bc_uuid TEXT PRIMARY KEY,
  format INTEGER NOT NULL,
  step_ms INTEGER NOT NULL,
  points INTEGER NOT NULL,
  weights TEXT NOT NULL,      -- JSON array, CompactFlow.w
  pressure TEXT,              -- JSON array, CompactFlow.p; NULL without a pressure sensor (#190)
  uploaded_at TEXT NOT NULL
);

-- One pour reading per Bean Conqueror brew with flow (plan 2026-10-27-pour-reading-recipes). Inputs are
-- kept so a stale-row query finds what to re-read; columns are what Parts C/D group on, reading = detail.
CREATE TABLE IF NOT EXISTS brew_pour_readings (
  bc_uuid TEXT PRIMARY KEY,
  detector_version INTEGER NOT NULL,
  flow_uploaded_at TEXT NOT NULL,   -- beanconqueror_brew_flows.uploaded_at it was read from
  water_g REAL, dose_g REAL, logged_brew_time TEXT,  -- BQ's logged inputs, as read
  brew_type TEXT,                   -- BrewerType it was read under (#250)
  structure_key TEXT,
  pattern TEXT NOT NULL,
  pour_count INTEGER NOT NULL,
  bloom_count INTEGER NOT NULL,
  bloom_hold_s REAL,
  ratio REAL,
  ratio_source TEXT,
  total_s REAL,
  drawdown_s REAL,
  swirl_count INTEGER NOT NULL,
  low_confidence INTEGER NOT NULL,
  immersion INTEGER NOT NULL,
  reading TEXT NOT NULL,            -- JSON PourReading
  curve TEXT,                       -- JSON CurveFacts, espresso and soup only (#190)
  read_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pour_readings_key ON brew_pour_readings(structure_key);
-- User-defined recipes (plan 2026-10-27-pour-reading-recipes); none seeded. definition = JSON RecipeDef.
CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  tags TEXT NOT NULL DEFAULT '[]',   -- JSON string[]: note aliases
  definition TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Drippers whose brews match only recipes tied to them (a property of the dripper, set from the recipe editor).
CREATE TABLE IF NOT EXISTS locked_drippers (name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS dismissed_structures (structure_key TEXT PRIMARY KEY, dismissed_at TEXT NOT NULL);
-- One recipe label per brew, rebuilt by rematchBrews. Brews without flow can only be 'logged'.
CREATE TABLE IF NOT EXISTS brew_recipe_matches (
  brew_id INTEGER PRIMARY KEY REFERENCES beanconqueror_brews(id) ON DELETE CASCADE,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  how TEXT NOT NULL CHECK (how IN ('logged', 'match', 'modified')),
  diffs TEXT NOT NULL DEFAULT '[]'   -- JSON { text: string; modified: boolean }[]
);
-- "Brew now" marks: the suggestion shown when a brew was started, later linked to the BQ brew it became.
CREATE TABLE IF NOT EXISTS brew_now_marks (
  id INTEGER PRIMARY KEY,
  coffee_id INTEGER NOT NULL REFERENCES coffees(id) ON DELETE CASCADE,
  marked_at TEXT NOT NULL,
  marked_local TEXT NOT NULL,
  grinder TEXT,
  dripper TEXT,
  filter TEXT,
  burrs TEXT, -- the picked burr set; '' = stock, NULL = not stored
  suggestion TEXT NOT NULL,
  brew_id INTEGER REFERENCES beanconqueror_brews(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','linked','skipped','expired'))
);
-- One row per BQ import or batch of coffees created from beans, for Undo (importBatches.ts). Times are epoch ms.
CREATE TABLE IF NOT EXISTS bq_batches (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('import','coffees')),
  actor TEXT,
  data TEXT NOT NULL,
  undone_at INTEGER
);
-- This account's names for the 11 roast steps. It shadows the shared table of the same name; the key keeps renamed rows.
CREATE TABLE IF NOT EXISTS roast_levels (degrees_of_roast REAL PRIMARY KEY, roast_level TEXT NOT NULL);
INSERT OR IGNORE INTO roast_levels (degrees_of_roast, roast_level) VALUES
  ${DEFAULT_ROAST_LEVELS.map((r) => `(${r.degrees_of_roast}, '${r.roast_level}')`).join(', ')};
-- What each stored number shows as (the same rule as shownStep in lib/roastLevels.ts).
CREATE VIEW IF NOT EXISTS roast_names AS
SELECT l.degrees_of_roast AS degrees, s.degrees_of_roast AS shown, s.roast_level AS name
FROM roast_levels l JOIN roast_levels s ON s.degrees_of_roast =
  CASE (SELECT value FROM app_meta WHERE key = 'roast_half_steps')
    WHEN 'up' THEN CAST(l.degrees_of_roast + 0.5 AS INTEGER)
    WHEN 'down' THEN MAX(CAST(l.degrees_of_roast AS INTEGER), l.degrees_of_roast > 0)
    ELSE l.degrees_of_roast END;
` + factsVersion(FACT_TABLES, 'main.');

// Tables that live only in shared.db (read through the attached `shared` schema), plus the shared default copy of the four
// override tables. Timestamps stay ISO text here, as they were in the single database.
export const sharedTablesSchema = `
CREATE TABLE IF NOT EXISTS roaster_images (
  roaster TEXT PRIMARY KEY COLLATE NOCASE,
  image_url TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS roaster_websites (
  roaster TEXT PRIMARY KEY COLLATE NOCASE,
  url TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trusted_hosts (
  host TEXT PRIMARY KEY COLLATE NOCASE,
  added_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS image_copies (
  url TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('coffees', 'roasters', 'gear')),
  file TEXT NOT NULL,
  PRIMARY KEY (url, kind)
);
CREATE TABLE IF NOT EXISTS gear_details (
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '{}',
  image_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (kind, name)
);

-- One row per paid search call (Tavily), written before the call, so the provider stays under the free plan's monthly
-- credits. Rows older than 31 days are pruned on each write (imageSuggest/providers/tavily.ts). account_id: who spent it.
CREATE TABLE IF NOT EXISTS search_usage (
  provider TEXT NOT NULL,
  at TEXT NOT NULL,
  account_id INTEGER
);

-- Backdrop color behind each displayed image (object-fit: contain), keyed by the exact URL. Written by server/imageFills.ts.
CREATE TABLE IF NOT EXISTS image_fills (
  url TEXT PRIMARY KEY,
  fill TEXT NOT NULL,
  banner TEXT -- the coffee page banner's color ('' = none found, NULL = not computed yet)
);

CREATE TABLE IF NOT EXISTS roast_levels (
  roast_level TEXT PRIMARY KEY,
  degrees_of_roast REAL
);

INSERT OR IGNORE INTO roast_levels (roast_level, degrees_of_roast) VALUES
  ('Green', 0.0),
  ('Hyperlight', 0.5),
  ('Ultralight', 1.0),
  ('Nordic Light', 1.5),
  ('Nordic', 2.0),
  ('Light', 2.5),
  ('Light/Medium', 3.0),
  ('Medium/Light', 3.5),
  ('Medium', 4.0),
  ('Medium/Dark', 4.5),
  ('Dark', 5.0);

-- Public short links for sharing long, filter-heavy views (see shortLinks.ts for the TTL/row-cap policy).
CREATE TABLE IF NOT EXISTS short_links (
  code TEXT PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_short_links_last_used ON short_links(last_used_at);

-- Cached roaster brew-recipe search; url NULL = none found.
CREATE TABLE IF NOT EXISTS roaster_recipes (
  roaster TEXT PRIMARY KEY COLLATE NOCASE,
  url TEXT,
  title TEXT,
  snippet TEXT,
  searched_at TEXT NOT NULL
);
`;
// Kept out of sharedTablesSchema: a trigger can't be created on an account connection's gear_details temp view (tests exec the tables there).
export const sharedFactsSchema = factsVersion(['gear_details']);
