// Which grinder and burr set a grind setting belongs to: a setting on one set means nothing on another. The page imports it too.

export const burrLabel = (grinder: string, set: string | null): string => (set ? `${grinder}, ${set}` : `${grinder} stock burrs`);

// Was this brew on the picked grinder and burrs (null = stock)? Two sets ticked match neither.
export const onBurrs = (r: { grinder: string | null; burrs?: string[] }, gear: { grinder: string | null; burrs?: string | null }): boolean =>
  r.grinder !== null && r.grinder === gear.grinder && (r.burrs?.length ?? 0) < 2 && (r.burrs?.[0] ?? null) === (gear.burrs ?? null);

// The grinder's name on one brew. On the picked grinder, a brew on other burrs says which: grindOn is the bare name while
// only one of its burrs has brews.
export const grinderLabel = (r: { grinder: string | null; grindOn?: string | null; burrs?: string[] },
  gear: { grinder: string | null; burrs?: string | null }): string | null =>
  r.grinder !== null && r.grinder === gear.grinder && (r.burrs?.length ?? 0) < 2 && !onBurrs(r, gear)
    ? burrLabel(r.grinder, r.burrs?.[0] ?? null) : r.grindOn ?? r.grinder;
