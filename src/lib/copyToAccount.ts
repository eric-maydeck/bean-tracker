// Client side of "Copy to my account" (#231): one POST to the signed-in visitor's own /api/copy.
export type CopyConflict =
  | { kind: 'coffee'; slug: string; status: 'backlog' | 'open' | 'archive'; movedDate: string | null }
  | { kind: 'recipe'; name: string; suggested: string }
  | { kind: 'pick'; name: string };
export type CopyResult = { href: string } | { conflict: CopyConflict } | { error: string };

// The button shows only to a signed-in visitor on someone else's page (not the account itself, not an admin viewing as someone).
export const showCopyButton = (d: { signedIn?: boolean; canEdit?: boolean; viewingAs?: unknown }): boolean => !!d.signedIn && !d.canEdit && !d.viewingAs;

export async function copyToAccount(accountHome: string, body: object): Promise<CopyResult> {
  try {
    const res = await fetch(`${accountHome}/api/copy`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (res.ok && typeof j.href === 'string') return { href: j.href };
    if (res.status === 409 && j.conflict) return { conflict: j.conflict };
    if (res.status === 404) return { error: "That isn't available to copy any more." };
    return { error: j.error ?? j.message ?? 'Could not copy that.' };
  } catch {
    return { error: 'Could not copy that.' };
  }
}

// The dialog's "already have it" wording; an archived coffee may have no finish date.
export const coffeeConflictText = (c: Extract<CopyConflict, { kind: 'coffee' }>, fmt: (d: string) => string): string =>
  c.status === 'backlog' ? 'in your backlog' : c.status === 'open' ? 'open now' : c.movedDate ? `you had it, finished ${fmt(c.movedDate)}` : 'you had it';
