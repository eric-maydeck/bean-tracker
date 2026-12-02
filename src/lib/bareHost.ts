// Client-safe: the host list's admin page stages hosts with this, and the server stores what it returns.
/** Bare host of a URL or host: lowercase, no leading "www.". Null when it isn't one. */
export function bareHost(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}
