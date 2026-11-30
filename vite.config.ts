import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter(),
      // '*' turns off the built-in form-origin check; src/lib/server/csrf.ts re-implements
      // it in the hook with one exempt path (the Basic-auth visualizer upload).
      csrf: { trustedOrigins: ['*'] },
      // Enforced; violations still reach /csp-report. Non-page responses get frame-ancestors from csrf.ts.
      // 'auto' lets SvelteKit add a nonce to its inline scripts.
      csp: {
        mode: 'auto',
        directives: {
          'default-src': ['self'],
          // Cloudflare Web Analytics injects its beacon script on prod pages.
          'script-src': ['self', 'https://static.cloudflareinsights.com'],
          // Inline style attributes and Svelte transitions need 'unsafe-inline'.
          'style-src': ['self', 'unsafe-inline', 'https://fonts.googleapis.com'],
          'font-src': ['self', 'https://fonts.gstatic.com'],
          // Remote candidate images (ImageSuggest, BeanBaseSearch).
          'img-src': ['self', 'data:', 'blob:', 'https:'],
          'connect-src': ['self'],
          'form-action': ['self'],
          'object-src': ['none'],
          'base-uri': ['self'],
          'frame-ancestors': ['none'],
          'report-uri': ['/csp-report']
        }
      },
      // Sets updated.current once a new build is live; the root layout then shows a Reload toast.
      // 5 min: a tab left open all night was ~2/3 of origin requests at 1/min (Cloudflare logs, 2026-11-30).
      version: { pollInterval: 300_000 }
    })
  ],
  test: {
    setupFiles: ['./vitest.setup.ts'],
    include: ['src/**/*.{test,spec}.{js,ts}', 'scripts/**/*.{test,spec}.{js,ts}'],
    // Default is cores - 1 threads; half is as fast for this suite and leaves the machine usable.
    maxWorkers: '50%'
  }
});
