import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb, isOwner } from '#lib/server/db.ts';
import { getCoffeeBySlug } from '#lib/server/coffees.ts';
import { getRoasterWebsite } from '#lib/server/roasterWebsites.ts';
import { creditFor } from '#lib/imageCredit.ts';
import { goTarget } from '#lib/server/goLink.ts';
import { isTrustedHost } from '#lib/server/trustedHosts.ts';

// Public, like the coffee page. Only ever redirects to a URL stored on this coffee (or its roaster's website).
// The owner's links, and links to a host on the trusted list (trustedHosts.ts), redirect straight away; any other
// account's link lands on the coffee page with the "You're leaving" dialog open, so our domain can't bounce visitors anywhere (#242).
export const GET: RequestHandler = async ({ params, url, locals }) => {
  if (locals?.noAccount) error(404, locals.noAccount); // unavailable account; endpoints skip the layout's 404
  if (locals?.sectionBlocked) error(403, 'This section is private'); // endpoints skip the layout load, so each checks the hook's flag
  const db = getDb();
  const coffee = getCoffeeBySlug(db, params.slug);
  if (!coffee) error(404, 'Coffee not found');
  const site = getRoasterWebsite(db, coffee.roaster);
  const to = url.searchParams.get('to');
  const target =
    to === 'credit' ? creditFor(coffee, site, coffee.roaster_image_url ?? null)?.href
    : to === 'product' ? coffee.product_url
    : null;
  if (!target || !/^https?:\/\//i.test(target)) error(404, 'No link');
  const href = await goTarget(target, site); // the dead-link fallback can swap in the roaster site, so trust is checked on the result
  if ((locals?.target && isOwner(locals.target.id)) || isTrustedHost(db, href)) redirect(302, href, { external: true });
  redirect(303, `/users/${params.username}/coffees/${params.slug}?leave=${to}`);
};
