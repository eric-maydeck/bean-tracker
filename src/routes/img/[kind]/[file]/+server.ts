// Our local image copies.
// Public like /s: every viewer needs the images. Does no work beyond one file
// read (no DB, no fetch, no sharp), from the account's folder, else the shared one; names are content hashes, so responses are
// immutable and CDNs/browsers cache them for a year.
import { error } from '@sveltejs/kit';
import { COPY_KINDS, COPY_FILE_RE, readCopy } from '#lib/server/imageCopies.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
  const kind = COPY_KINDS.find((k) => k === params.kind);
  if (!kind || !COPY_FILE_RE.test(params.file)) error(404, 'Not found');
  let body: Buffer;
  try {
    body = await readCopy(kind, params.file);
  } catch {
    error(404, 'Not found');
  }
  return new Response(new Uint8Array(body), {
    headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable' }
  });
};
