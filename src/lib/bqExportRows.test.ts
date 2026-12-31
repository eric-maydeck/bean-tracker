import { describe, expect, it } from 'vitest';
import { counts, downloadLabel } from './bqExportRows';

const pick = (key: string, ticked: boolean) => ({ key, sig: 's', ticked });

describe('bq export rows', () => {
  it('counts ticked changes and new beans apart', () => {
    expect(counts([pick('1:cost', true), pick('1:farm', false), pick('2:new', true), pick('3:new', false)]))
      .toEqual({ changes: 1, newBeans: 1 });
  });

  it('labels the download', () => {
    expect(downloadLabel({ changes: 52, newBeans: 12 })).toBe('Download: 52 changes, 12 new beans');
    expect(downloadLabel({ changes: 1, newBeans: 1 })).toBe('Download: 1 change, 1 new bean');
    expect(downloadLabel({ changes: 0, newBeans: 0 })).toBe('Download: 0 changes, 0 new beans');
  });
});
