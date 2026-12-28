// A made-up export zip holding just these beans, for tests that go through the upload.
import { zipOf } from './fixture';

export type ZipBag = { id: string; name?: string; roaster?: string; roastDate?: string; group?: string };

export async function bagZip(bags: ZipBag[]): Promise<File> {
  const BEANS = bags.map((b) => ({
    config: { uuid: b.id, unix_timestamp: 1_772_000_000 }, name: b.name ?? b.id, roaster: b.roaster ?? 'Acme',
    roastingDate: `${b.roastDate ?? '2026-03-01'}T12:00:00.000Z`, weight: 250, cost: 20, frozenGroupId: b.group ?? ''
  }));
  const bytes = await zipOf({ 'Beanconqueror.json': JSON.stringify({ BEANS, BREWS: [] }) });
  return new File([bytes as BlobPart], 'Beanconqueror.zip');
}
