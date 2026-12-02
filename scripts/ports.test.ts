import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PREVIEW_BASE, numFor, portFor, previewDbFor } from './ports.ts';

describe('ports', () => {
  it('portFor wraps at 100', () => {
    expect(portFor(7, 5173)).toBe(5180);
    expect(portFor(107, 5173)).toBe(5180);
    expect(portFor(0, 5200)).toBe(5200);
    expect(portFor(26, PREVIEW_BASE)).not.toBe(5199);
  });
  it('previewDbFor resolves under the main checkout', () => {
    expect(previewDbFor(null)).toMatch(/\/\.preview-data\/prod-copy(\.db)?$/);
  });
  it('previewDbFor with no copy yet is the prod-copy folder', () => {
    const d = mkdtempSync(join(tmpdir(), 'ports-'));
    expect([previewDbFor(null, d), previewDbFor(12, d)]).toEqual([join(d, 'prod-copy'), join(d, 'prod-copy-12')]);
  });
  it("previewDbFor takes an old single-file copy, and an issue follows the shared copy's shape", () => {
    const d = mkdtempSync(join(tmpdir(), 'ports-'));
    writeFileSync(join(d, 'prod-copy.db'), '');
    expect([previewDbFor(null, d), previewDbFor(12, d)]).toEqual([join(d, 'prod-copy.db'), join(d, 'prod-copy-12.db')]);
    mkdirSync(join(d, 'prod-copy-12'));
    expect(previewDbFor(12, d)).toBe(join(d, 'prod-copy-12'));
    mkdirSync(join(d, 'prod-copy'));
    expect([previewDbFor(null, d), previewDbFor(7, d)]).toEqual([join(d, 'prod-copy'), join(d, 'prod-copy-7')]);
  });
  it('numFor offsets p ids', () => {
    expect([numFor('142'), numFor('p12'), numFor('x'), numFor('')]).toEqual([142, 62, null, null]);
  });
});
