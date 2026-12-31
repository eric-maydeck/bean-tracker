# Design system

Where the visual values live. Every value cites its file; the numbered rules and
what `checkLayout` enforces are in `docs/ui-rules.md`. Change a value in the
cited file, not by copying it elsewhere.

## Colour tokens (`src/app.css`, `:root`)

- Surface: `--color-bg` #faf7f2, `--color-surface` #ffffff, `--color-border` #e6ddd2.
- Text: `--color-text` #2b211b, `--color-text-muted` #6b5c4f, `--color-label` #5c3a24 (bold tile names).
- Accent: `--color-accent` #8a5a3b, `--color-accent-contrast` #ffffff. Links, primary buttons, pressed toggles.
- Status: `--color-urgent` #c0392b, `--color-fresh` #4a7c59, `--color-frozen` #2e6f9e, `--color-warm` #d68910.
- Categorical series: `--series-1`..`--series-14` (7 hues x 2 tones) with a matching `-ink` text tone each; `--series-other` for "Other".
- Chart browns: `--series-brown-1..3`. Signed deltas: `--div-low` / `--div-mid` / `--div-high` plus `-ink` text variants.
- Dark theme: the `@media (prefers-color-scheme: dark)` block re-declares the tokens (`:root:not([data-theme='light'])`), so use tokens, never literal colours.

## Spacing, radius, shadow (`src/app.css`, `:root`)

- Scale: `--space-1` 0.25rem, `--space-2` 0.5rem, `--space-3` 0.75rem, `--space-4` 1rem, `--space-5` 1.5rem, `--space-6` 2rem.
- `--radius` 10px on cards, buttons, selects. `--shadow` at rest, `--shadow-hover` on hover (cards also lift 1px).

## Type (`src/app.css`)

- `body`: `--font-sans` (Karla), 14px, line-height 1.5.
- `h1` to `h3`: `--font-display` (Lora), weight 600, line-height 1.25. `h1` 1.5rem, `h2` 1rem.
- Small text: `.stat-label` 0.72rem uppercase muted; table text 0.9rem; control text 0.85rem.
- Numbers in columns use `font-variant-numeric: tabular-nums`.

## Controls

- Tap target: 44px minimum on phones (`.card-actions .button` `min-height: 44px`; `.ctl-select` goes to `min-height: 44px; font-size: 16px` under `@media (max-width: 640px)`, which also stops iOS input zoom).
- Click targets fit their content: a button or link covers its icon, its text and its padding, never stretched empty space. To put one on its own line, use `display: flex; width: fit-content`, not `width: 100%` or `flex-basis: 100%`. Charts and tooltips may be exceptions, where a whole-area hit helps.
- Desktop select: `.ctl-select` `min-height: 2.25rem`, 0.85rem text (`src/app.css`).
- Button: `.button` is padding `--space-2` x `--space-4`, accent fill, inverts on hover; variants `.button-secondary`, `.button-danger`, `.button-success`, `.button-ghost`. Icon-only: `.button.button-icon`.
- Coffee search: `CoffeeSearch.svelte`, one box in four placements (nav, folded-rail panel, phone drawer, coffee page); a results list of up to 8 rows (40px thumbnail on its fill, bold name, muted `roaster · origin · processing`, matches in `<mark>`, the Open / Backlog / Archive badge) and a "See all N in Coffees" footer. Nav and page lists render in the top layer (`popover="manual"`) so no clip cuts them. Matching: `coffeeSearch.ts`; client cache and ranking: `coffeeSearchClient.ts`.
- Icons: one set, Phosphor regular paths in `src/lib/components/Icon.svelte`. No emoji.
- Wizard column: `.wizard` caps every sign-up and setup page at 48rem; `.wizard-form` caps a form of text fields at 20rem (`src/app.css`).
- Notice: `.notice` (with `role="status"`), a tinted block with a left bar for a page-level message such as a closed sign-up (`src/app.css`). Warm by default; `.notice-fresh` (green) and `.notice-urgent` (red) recolor it (`VisibilityControls.svelte`'s live line).
- Top bar (`ViewAsBar.svelte`): amber while an admin views as someone, lavender on someone else's pages (`--visiting*` in `src/app.css`, the same in both themes). An attention bar is bright, not a muted tint, and its button is a light tint of the bar's own color, never the brown accent and never a very dark fill (user, 2026-12-28, #272). Its height is `--viewas-h`; pinned things and jump links must clear it.
- Selectable on/off chip: `.toggle-chip`, a label around a visually hidden radio or checkbox (or a `button[aria-pressed]`), accent fill when on (`src/app.css`). Examples: `RecipeEditor.svelte` pour lengths, `VisibilityControls.svelte`.
- Toggle / segmented switch: `.tab-group` of `button[aria-pressed]`, accent fill when pressed, `aria-disabled` plus a title for an unavailable option (`src/app.css`). Use for 2 to 4 short options; a native `select` for 5+ (`ui-rules.md` rule 32).

- Disabled control: one shared rule in `src/app.css` for `:disabled` and `[aria-disabled='true']` on segmented buttons, the menu button and selects: muted fill, dashed muted border, label at 4.5:1+, `cursor: not-allowed`, no hover. Prefer `aria-disabled` plus a tip (`labelTip`) over native `disabled` where the reason matters (a native disabled control shows no tip on a tap). Never signal disabled by faint text or opacity alone. A disabled select whose tip is on the select itself (the Filters dialog's gear selects) stays in the tab order, so the tip shows on focus and on a tap.
- On/off setting: `Switch` (`src/lib/components/Switch.svelte`), a real `<input type="checkbox" role="switch">` (forms post it, keyboards work) with a 40x24 accent track and a 44px tap target; `label` is its accessible name, `disabled` greys it. Use it for every on/off setting, never a bare checkbox.
- Settings subpages (Account): `SettingCard` (`src/lib/components/SettingCard.svelte`: surface card, small uppercase muted heading) holding `SettingRow`s (`SettingRow.svelte`: bold label and a one-line muted help on the left, the control on the right; wraps under the text on phones). `child` indents a row under its parent switch and `disabled` greys it until the parent is on. A select row saves on change and toasts with Undo (`account/SettingSelect.svelte`).

## Layout and patterns

- Navigation: one drill-in site nav (`src/lib/nav.ts` model, `SiteNav.svelte`). Desktop: a left sidebar that collapses to an icon rail (the choice is the `nav` cookie, so the server renders the right width). Phone: a bottom bar (Coffees · On Deck · Pick · Stats · Menu) plus the same panel as a drawer; Account and Sign in live only in the drawer (owner, 2026-11-29; replaces "both"). Pick, like Stats, keeps the current URL when tapped on its own page. Stats drills into its own views panel (`← Main menu` to return). The current page wears variant B's accent rail: 3px accent bar, accent label, `-fill` icon, tinted fill, `aria-current="page"`; Stats shows a quieter "contains current" state. A Stats page has no nav of its own: its `.page-subtitle` (Lora, accent) under the h1 names the view.
- Width: `--container-max` 1416px on `.container` and the nav (`src/app.css`).
- Card: `.card` is surface, 1px border, `--radius`, `--shadow`, `--space-4` padding. Lists use `.grid` (`repeat(auto-fill, minmax(260px, 1fr))`, gap `--space-4`). Example: `src/routes/users/[username]/coffees/+page.svelte`.
- Stat tile: `.stat-item` is a square (`aspect-ratio: 1`) card; compact rows drop the ratio. `.stat-grid` is `auto-fill, minmax(140px, 1fr)` (`src/app.css`).
- Section break: `.section-heading` adds a top border and `--space-6` margin.
- Section headings: a fixed section's `h2`/`h3` is a `HeadingAnchor` with a plain-word `id` (ui-rules 56); the id sits on the heading, not its `<section>`.
- Table: `table.data-table` at 100% width, `--space-2` x `--space-3` cell padding, 1px row borders, hover tint. Wide tables sit in `.table-scroll` (`overflow-x: auto`), never scroll the page. Example: `src/routes/users/[username]/coffees/+page.svelte`, `src/routes/users/[username]/stats/ReportCard.svelte`.
- Breakpoints: phone is `max-width: 640px` (narrow layout, 44px targets); `max-width: 419px` for the narrowest; `max-height: 450px` is phone landscape (one short row, captions hidden but kept as `aria-label`). `src/app.css`.
- Test viewports: 360, 390, 480, 768, 1280 wide, phone portrait 480x909, phone landscape 1003x333 (`tests/ui/viewports.ts`).

## Chart types

Every `Chart.svelte` chart picks a `kind` (`src/lib/components/chartKinds.ts`); the kind sets orientation and label rules, so a new chart picks one and gets them for free.

| Kind | For | Orientation | Labels |
|---|---|---|---|
| `categories` | Named, unordered things (device, water, process, roast) | Upright up to 7 bars (5 when the tile is under 440px wide); rows above that | Upright: 2 lines, then "…". Rows: fixed label width, "…". Full name in the tooltip. |
| `ranking` | Top-N lists (On hand) | Always rows | Fixed label width, "…" |
| `sequence` | Ordered steps (hours, weekdays, brew #, age buckets) | Always upright | 2 lines reserved; crowded labels are skipped, never rotated |
| `timeline` | Dates (line charts, bars by month) | Always upright | As `sequence`, flat date labels |

- Outside the kinds: `DeltaBars` (above/below-average rows, follow-up #281) and Recaps' SVG charts (`RecapViz.svelte`, single-line labels). The hand-built `StackedBars`, Insights findings bars and Sweet spots minis use the same label tokens (`--axis-font`, `--axis-lh`, `--axis-label-h`, `--row-label-w` in `app.css`, sized by the chart's container).
- Paired `categories` charts flip together (upright or rows), even when stacked on a phone: never mixed orientations in a pair.
- Every category axis reserves two label lines (a short label leaves the second blank); longer ones end in "…" and the tooltip has the full text. Row labels have a fixed width, never sized from the data.
- Two Categories charts in one row flip to rows together.
- Plot bottoms of charts side by side are level (within 1px) at every viewport; `checkLayout` enforces it (ui-rules 57).
- Levelling: charts in a row end their plots level by reserving the row's tallest under-chart block. A Findings chart card with no text under its chart (`data-plot-free`, set in `Insights.svelte`) is not levelled: its chart and the value above it grow, capped at 1.5x its row mates' plot, and `checkLayout` skips it. Do not add a caption just to level it.
- Legends: legend charts in a row stay level; a shorter legend is centred in the band the row's tallest legend sets (spare space above and below it, `legendBand` in `Chart.svelte`). A legend is never clipped: it takes its full height, and a card whose legend needs more than its minimum (Leaderboards' `.time-chart`, 12rem) grows via `--legend-need`; `checkLayout` rule 12 fails a clipped legend (`data-legend-overflow`).
- A tick label cut to "…" shows its full text as the canvas title on hover (no touch equivalent).

## Rules

Summarises the numbered rules in `docs/ui-rules.md`.

- One place per action. Do not offer the same control in two spots.
- One term per concept, used everywhere (for example "Sign in" and "Sign out", never mixed with "Log out").
- Alike things look alike: menu items share icon and button style; icons come from the one set.
- Units attach to the number: `30s`, `18g`, `91°C`, `1:16.7`. An initialism such as masl is not a unit: `1,500 masl`. "bar" is a word and takes a space: `9.8 bar`.
- Seamless controls: swapping a control or showing other data on a toggle keeps sizes, positions, plot area and axes fixed. Content pushes things down only when it really changes (added text or lines). A swapped button label keeps the button's dimensions.
- Fill panel space: visible empty space inside a panel that groups tiles or charts is a defect. Add content or change the layout.
- Data-agnostic layouts: rules key off available width and content, never a known dataset or one screen size. Check thin data and large data, and sizes between the breakpoints.
- URL state: every page and view state (tabs, filters, sort, search, layout, pickers) is addressable by URL. A fresh visit and Reset give a bare URL; a default the user explicitly picks may be written. Inline edit state (edit mode, staged edits, inline add form, expanded row) never goes in the URL. Hand-built URL values are case-insensitive. Ship each new page with its params and a test for the param parser.
- Edit forms use the same groups and field order as the page they edit. Change both in the same commit.
- Opening a picker, menu or panel never focuses its text input; focus the list or the opener, so a phone keyboard does not pop up.
- Every UI change gets automated layout checks (no sideways scroll, no wrapping or clipped buttons and chips, 44px targets on phones, aligned rows) at all test viewports before a manual check. Add each new state to `tests/ui`.
- Alignment: `table.data-table` th and td are all `text-align: left` (`src/app.css:908`), numeric columns included; only tooltip value columns (`.tip-rows dd`) right-align, with `tabular-nums` so digits line up (`src/app.css:2923-2924`). Tile captions: the first line and the value stay level across a row, extra lines flow down (`ui-rules.md` rule 44). Sibling controls in one bar share a baseline (`ui-rules.md` rule 32).
