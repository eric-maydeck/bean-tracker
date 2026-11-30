import { describe, it, expect, vi } from 'vitest';
import { POST } from './+server';

const post = (body: string) => POST({ request: new Request('http://localhost/csp-report', { method: 'POST', body }) } as never);

describe('csp-report', () => {
  it('logs one truncated line for a legacy report and returns 204', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await post(JSON.stringify({ 'csp-report': { 'blocked-uri': 'https://evil.test/' + 'a'.repeat(500), 'violated-directive': 'script-src', 'document-uri': 'http://localhost/x' } }));
    expect(res.status).toBe(204);
    expect(warn).toHaveBeenCalledOnce();
    const line = warn.mock.calls[0][0] as string;
    expect(line).toContain('directive=script-src');
    expect(line.length).toBeLessThan(400);
    warn.mockRestore();
  });

  it('accepts the Reporting API shape and swallows junk', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await post(JSON.stringify([{ body: { blockedURL: 'inline', effectiveDirective: 'style-src' } }]))).status).toBe(204);
    expect(warn.mock.calls[0][0]).toContain('blocked=inline directive=style-src');
    expect((await post('not json')).status).toBe(204);
    warn.mockRestore();
  });

  it('caps logging at 60 lines a minute', async () => {
    vi.useFakeTimers({ now: Date.now() + 120_000, toFake: ['Date'] }); // fresh window after the tests above
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const report = JSON.stringify({ 'csp-report': { 'violated-directive': 'img-src' } });
    for (let i = 0; i < 61; i++) expect((await post(report)).status).toBe(204);
    expect(warn).toHaveBeenCalledTimes(60);
    vi.advanceTimersByTime(60_000);
    await post(report);
    expect(warn).toHaveBeenCalledTimes(61);
    warn.mockRestore();
    vi.useRealTimers();
  });
});
