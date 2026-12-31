// Test fixtures: the roast numbers a level with its default name carries.
import { DEFAULT_ROAST_LEVELS } from '#lib/roastLevels.ts';

export const roastOf = (name: string | null | undefined) => {
  const n = DEFAULT_ROAST_LEVELS.find((l) => l.roast_level === name)?.degrees_of_roast ?? null;
  return { roastShown: n, roastDegrees: n };
};
