/** Chart kinds: each carries its axis-label rules so plot bottoms line up across a row of charts. */
export type ChartKind = 'categories' | 'sequence' | 'timeline' | 'ranking';

/** Most category labels shown upright on a wide / narrow tile; more switches to row (horizontal bar) layout. */
export const UPRIGHT_MAX = 7;
export const UPRIGHT_MAX_NARROW = 5;
/** Tiles narrower than this (px) count as narrow (phone-portrait tile below, 2-column desktop tile above). */
export const NARROW_TILE_PX = 440;

/** True when a categories chart has too many labels to stay upright and should render as rows. */
export function categoriesRows(count: number, tileWidth: number): boolean {
  return count > (tileWidth < NARROW_TILE_PX ? UPRIGHT_MAX_NARROW : UPRIGHT_MAX);
}

/** The width a pair decides by: the narrowest measured tile; Infinity (wide) while none is measured yet. */
export function pairWidth(widths: (number | undefined)[]): number {
  return Math.min(Infinity, ...widths.filter((w): w is number => !!w));
}

/** Rows decision for charts sharing a row: the largest category count decides for all. */
export function pairRows(counts: number[], tileWidth: number): boolean {
  return categoriesRows(Math.max(0, ...counts), tileWidth);
}

/** Wrap a label into at most `lines` lines (greedy by word, long words broken by character); the last line gets "…" when text remains. */
export function fitLines(label: string, maxWidth: number, measure: (s: string) => number, lines = 2): string[] {
  let rest = label.trim();
  if (measure(rest) <= maxWidth) return [rest];
  const out: string[] = [];
  while (rest) {
    if (out.length === lines - 1) {
      if (measure(rest) <= maxWidth) { out.push(rest); break; }
      let cut = rest;
      while (cut && measure(cut + '…') > maxWidth) cut = cut.slice(0, -1);
      out.push(cut.trimEnd() + '…');
      break;
    }
    if (measure(rest) <= maxWidth) { out.push(rest); break; }
    let line = '';
    for (const word of rest.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (measure(next) <= maxWidth) { line = next; continue; }
      if (!line) { // one word wider than the line: break by characters
        let n = word.length;
        while (n > 1 && measure(word.slice(0, n)) > maxWidth) n--;
        line = word.slice(0, n);
      }
      break;
    }
    out.push(line);
    rest = rest.slice(line.length).trimStart();
  }
  return out;
}
