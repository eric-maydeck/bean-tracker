// Roast levels (#349): 11 steps of BQ's 0-5 roast scale. A coffee stores the number; each account names the steps and
// can turn half steps off, which only changes what is shown. Pure: pages import it too.

export type HalfSteps = 'on' | 'up' | 'down' | 'keep';

export const DEFAULT_ROAST_LEVELS: readonly { roast_level: string; degrees_of_roast: number }[] = [
  'Green', 'Hyperlight', 'Ultralight', 'Nordic Light', 'Nordic', 'Light', 'Light/Medium', 'Medium/Light', 'Medium', 'Medium/Dark', 'Dark'
].map((roast_level, i) => ({ roast_level, degrees_of_roast: i / 2 }));

/** The step a number shows as. Down keeps 0.5 at 1: 0 is Green. */
export function shownStep(degrees: number, half: HalfSteps): number {
  if (half === 'up') return Math.ceil(degrees);
  if (half === 'down') return degrees > 0 ? Math.max(Math.floor(degrees), 1) : 0;
  return degrees;
}

/** The steps whose names are shown: all 11, or the 6 whole ones while rounding. */
export function checkedSteps(half: HalfSteps): number[] {
  return DEFAULT_ROAST_LEVELS.map((r) => r.degrees_of_roast).filter((d) => shownStep(d, half) === d);
}

/** Why a name can't be used on its own, else null. */
export function nameProblem(name: string): string | null {
  const t = name.trim();
  if (!/[^\s-]/.test(t)) return 'Give this level a name';
  return t.length > 30 ? 'Use 30 characters or fewer' : null;
}

/** All 11 names, hidden ones too: the previous release finds a level by its name, so no two may match (rollback). */
export function nameErrors(names: ReadonlyMap<number, string>): Map<number, string> {
  const checked = [...names].map(([step, name]) => ({ step, name: name.trim() }));
  const errors = new Map<number, string>();
  for (const { step, name } of checked) {
    const problem = nameProblem(name);
    if (problem) errors.set(step, problem);
    else if (checked.some((o) => o.step !== step && o.name.toLowerCase() === name.toLowerCase()))
      errors.set(step, 'Two levels have this name');
  }
  return errors;
}

export const roastParam = (shown: number): string => String(shown);

export type RoastNames = { degrees: number; shown: number; name: string }[];

/** What people read for a roast param: the account's name of that level, else the value as it is (an unknown one). */
export const roastName = (param: string, names: RoastNames): string => names.find((n) => roastParam(n.degrees) === param)?.name ?? param;

/** A link's roast value (number, own name or default name) as the number of the step it shows as. */
export function parseRoastParam(raw: string, names: RoastNames): string | null {
  const t = raw.trim().toLowerCase();
  const fallback = DEFAULT_ROAST_LEVELS.find((d) => d.roast_level.toLowerCase() === t)?.degrees_of_roast;
  const row =
    names.find((n) => roastParam(n.degrees) === t) ??
    names.find((n) => n.name.toLowerCase() === t) ??
    names.find((n) => n.degrees === fallback);
  return row ? roastParam(row.shown) : null;
}
