import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.ts';

// Bean Conqueror opens this link after an upload; send it to the (public) coffee page of that brew.
export const GET: RequestHandler = ({ params, locals }) => {
  if (locals?.noAccount) error(404, locals.noAccount); // unavailable account; endpoints skip the layout's 404
  if (locals?.sectionBlocked) error(403, 'This section is private'); // endpoints skip the layout load, so each checks the hook's flag
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(params.id)) error(404, 'Not found');
  const row = getDb()
    .prepare(
      `SELECT c.slug FROM beanconqueror_brews b
       JOIN beanconqueror_beans bn ON bn.id = b.bean_id JOIN coffees c ON c.id = bn.coffee_id
       WHERE b.bc_uuid = ?`
    )
    .get(params.id) as { slug: string } | undefined;
  const home = `/users/${params.username}`;
  redirect(303, row ? `${home}/coffees/${row.slug}` : `${home}/coffees`);
};
