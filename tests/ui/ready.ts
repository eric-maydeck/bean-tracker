import { expect, request, type Page } from '@playwright/test';

// Replaces networkidle (~500ms quiet window per load). Page data is server-rendered and client
// fetches only happen on user action, so ready = hydrated + fonts + eager images
//.
export async function waitReady(page: Page) {
  await page.waitForFunction(() =>
    document.documentElement.hasAttribute('data-hydrated') &&
    [...document.images].every((i) => i.complete || i.loading === 'lazy'));
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}
export async function gotoReady(page: Page, url: string) {
  await page.goto(url, { waitUntil: 'load' });
  await waitReady(page);
}
export async function reloadReady(page: Page) {
  await page.reload({ waitUntil: 'load' });
  await waitReady(page);
}

// The SSR head tags of `path`, read signed out through the request API and parsed in the page, so it holds in dev and prod builds.
export async function previewTags(page: Page, path: string): Promise<Record<string, string>> {
  const ctx = await request.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const res = await ctx.get(path);
    expect(res.status()).toBe(200);
    const html = await res.text();
    return await page.evaluate((h) => {
      const out: Record<string, string> = {};
      for (const m of new DOMParser().parseFromString(h, 'text/html').head.querySelectorAll('meta[property], meta[name]'))
        out[m.getAttribute('property') ?? m.getAttribute('name')!] = m.getAttribute('content') ?? '';
      return out;
    }, html);
  } finally {
    await ctx.dispose();
  }
}
