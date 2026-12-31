// Export to BQ (#160): what the page shows and sends back. Client-safe.
// `format`: only the writing differs ("🇧🇷 Brazil" and "Brazil").
export type ExportRow = { key: string; label: string; from: string | null; to: string; sig: string; ticked: boolean; format: boolean };
export type ExportCoffee = { id: number; slug: string; name: string; roaster: string; parts: number; rows: ExportRow[] };
export type ExportNew = { id: number; slug: string; name: string; roaster: string; key: string; sig: string; ticked: boolean; looksLike: string | null };
export type ExportView = { exportedAt: string; stale: boolean; coffees: ExportCoffee[]; newBeans: ExportNew[]; notes: string[] };
export type Pick = { key: string; sig: string; ticked: boolean };

export const counts = (picks: Pick[]): { changes: number; newBeans: number } => {
  const on = picks.filter((p) => p.ticked);
  const newBeans = on.filter((p) => p.key.endsWith(':new')).length;
  return { changes: on.length - newBeans, newBeans };
};

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
export const countText = (c: { changes: number; newBeans: number }): string =>
  `${some(c.changes, 'change')}, ${some(c.newBeans, 'new bean')}`;
export const downloadLabel = (c: { changes: number; newBeans: number }): string => `Download: ${countText(c)}`;
