// Which grinder and burr set a grind setting belongs to: a setting on one set means nothing on another. The page imports it too.

export const burrLabel = (grinder: string, set: string | null): string => (set ? `${grinder}, ${set}` : `${grinder} stock burrs`);

// Was this brew on the picked grinder and burrs (null = stock)? Two sets ticked match neither.
export const onBurrs = (r: { grinder: string | null; burrs?: string[] }, gear: { grinder: string | null; burrs?: string | null }): boolean =>
  r.grinder !== null && r.grinder === gear.grinder && (r.burrs?.length ?? 0) < 2 && (r.burrs?.[0] ?? null) === (gear.burrs ?? null);
