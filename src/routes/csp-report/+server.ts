import type { RequestHandler } from './$types';

// Public on purpose (outside /api, which is admin-gated): browsers post CSP reports
// without credentials. Log one short line; the 64KB body cap in hooks still applies.
const clip = (v: unknown) => String(v ?? '').slice(0, 200);

// ponytail: one global cap (60 lines/min) so a flood can't fill the logs; per-IP if real reports get dropped.
const MAX_PER_MIN = 60;
let windowStart = 0;
let logged = 0;
export function underLogCap(now: number): boolean {
  if (now - windowStart >= 60_000) [windowStart, logged] = [now, 0];
  return ++logged <= MAX_PER_MIN;
}

export const POST: RequestHandler = async ({ request }) => {
  if (!underLogCap(Date.now())) return new Response(null, { status: 204 });
  try {
    const body = JSON.parse(await request.text());
    // Legacy `{ "csp-report": {...} }` or Reporting API `[{ body: {...} }]`.
    const r = body?.['csp-report'] ?? (Array.isArray(body) ? body[0]?.body : null) ?? {};
    const blocked = r['blocked-uri'] ?? r.blockedURL;
    const directive = r['violated-directive'] ?? r.effectiveDirective;
    const doc = r['document-uri'] ?? r.documentURL;
    console.warn(`csp-report blocked=${clip(blocked)} directive=${clip(directive)} document=${clip(doc)}`);
  } catch {
    // malformed report: nothing to log
  }
  return new Response(null, { status: 204 });
};
