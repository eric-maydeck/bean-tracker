import { error, redirect } from '@sveltejs/kit';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { resolveShortLink } from '#lib/server/shortLinks.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
  const url = resolveShortLink(getSharedDb(), params.code, new Date());
  if (!url) error(404, 'This link has expired');
  redirect(303, url);
};
