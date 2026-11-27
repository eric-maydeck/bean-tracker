import { parseGuide } from '#lib/help.ts';

const files = import.meta.glob('/docs/guide/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
export const guides = Object.entries(files).map(([p, src]) => parseGuide(p.replace(/^.*\/(.*)\.md$/, '$1'), src));
