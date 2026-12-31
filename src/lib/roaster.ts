// How roaster names are told apart. Pure and client-safe: the server stores by it, and the bag review page matches with it.

export function normalizeRoaster(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(the|coffees?|roasters?|roastery|roasting|co|company)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

// Accents don't tell roasters apart. normalizeRoaster keeps only a-z, so a name with any other letter is compared as typed.
function key(name: string): string {
  const plain = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return (/[^\P{L}a-z]/u.test(plain) ? '' : normalizeRoaster(plain)) || `=${name.trim().toLowerCase()}`;
}

// The known spelling of a typed roaster (the first of `known` with its key), else the first one seen here.
export function roasterSpeller(known: Iterable<string>): (typed: string) => string {
  const exact = new Set<string>();
  const byKey = new Map<string, string>();
  const add = (name: string) => {
    exact.add(name);
    if (!byKey.has(key(name))) byKey.set(key(name), name);
  };
  for (const name of known) add(name);
  return (typed) => {
    if (exact.has(typed)) return typed;
    const found = byKey.get(key(typed));
    if (found !== undefined) return found;
    add(typed);
    return typed;
  };
}
