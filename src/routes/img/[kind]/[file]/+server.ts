// Our local image copies.
// Public like /s: every viewer needs the images. Does no work beyond one file
// read (no DB, no fetch, no sharp), from the shared folder, else the owner's; names are content hashes, so responses are
// immutable and CDNs/browsers cache them for a year.
import { error } from '@sveltejs/kit';
import { ownerId } from '#lib/server/db.ts';
import { COPY_KINDS, COPY_FILE_RE, readCopy } from '#lib/server/imageCopies.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
  const kind = COPY_KINDS.find((k) => k === params.kind);
  if (!kind || !COPY_FILE_RE.test(params.file)) error(404, 'Not found');
  let body: Buffer;
  try {
    // No account on a root URL: the shared folder (readCopy), then the owner's own (their roaster and gear defaults, photos linked before /users/<name>/img).
    body = await readCopy(kind, params.file).catch(() => readCopy(kind, params.file, ownerId()));
  } catch {
    error(404, 'Not found');
  }
  return new Response(new Uint8Array(body), {
    headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable' }
  });
};
