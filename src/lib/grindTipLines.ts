// The tip of a cut label naming a burr set, one part per line: "Finest grind · ZP6, Set" is Finest grind / ZP6 / Set.
// Splits only after a known grinder (names can hold commas), longest first. A label with no burr set comes back unchanged.
export function grindTipLines(label: string, grinders: readonly string[]): string | string[] {
  let split = false;
  const lines = label.split(' · ').flatMap((part) => {
    if (grinders.includes(part)) return [part];
    const g = grinders.filter((n) => part.startsWith(`${n}, `) || part === `${n} stock burrs`).sort((a, b) => b.length - a.length)[0];
    if (!g) return [part];
    split = true;
    return [g, part === `${g} stock burrs` ? 'Stock burrs' : part.slice(g.length + 2)];
  });
  return split ? lines : label;
}
