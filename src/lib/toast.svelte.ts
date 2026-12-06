// Site-wide status toasts, rendered by Toast.svelte in the root layout. Several can show at once (newer below older).
// showToast('Coffee "X" marked as open.', { undo: () => reverse() }) adds an Undo button; the toast pauses on hover and focus.
export interface ToastItem {
  id: number;
  text: string;
  undo?: () => Promise<unknown> | unknown;
  reload?: boolean; // the "new version" toast: a Reload button, and it stays until used
  link?: { label: string; href: string }; // a link after the text ("Open it")
}

export const toasts = $state<ToastItem[]>([]);

// A toast starting to fade bumps the counter; the others then keep at least BUMP_MS, so they leave one after another.
export const leaving = $state({ n: 0 });
export const BUMP_MS = 1200;
export const remainingAfterLeave = (left: number): number => Math.max(left, BUMP_MS);
export const noteLeaving = (): void => void leaving.n++;
let nextId = 1;

export function showToast(text: string, opts: { undo?: ToastItem['undo']; reload?: boolean; link?: ToastItem['link'] } = {}): number {
  const id = nextId++;
  toasts.push({ id, text, undo: opts.undo, reload: opts.reload, link: opts.link });
  return id;
}

export function dismissToast(id: number): void {
  const i = toasts.findIndex((t) => t.id === id);
  if (i >= 0) toasts.splice(i, 1);
}

// Runs a toast's reverse action, then swaps it for "Undone." (or the error text).
export async function undoToast(t: ToastItem): Promise<void> {
  dismissToast(t.id);
  try {
    await t.undo?.();
    showToast('Undone.');
  } catch (e) {
    showToast(e instanceof Error && e.message ? e.message : 'Could not undo that.');
  }
}
