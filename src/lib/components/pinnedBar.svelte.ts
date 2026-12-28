// Viewport px of what is pinned at the top: the phone short row (3.5rem) or, on desktop, the page's pinned part, plus the view-as / visiting bar above it.
// Written only by CollapsibleBar; read by things that must clear it.
export const pinnedBar = $state({ h: 0 });
