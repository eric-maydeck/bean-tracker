import { describe, it, expect } from 'vitest';
import { POST } from './+server';

// Copying writes to the visitor's own account; refused before the db or the body is touched.
describe('/api/copy', () => {
  it('401s POST without the session', async () => {
    await expect(
      POST({ request: new Request('http://localhost/api/copy', { method: 'POST', body: '{}' }), locals: { canEdit: false } } as Parameters<typeof POST>[0])
    ).rejects.toMatchObject({ status: 401 });
  });
});
