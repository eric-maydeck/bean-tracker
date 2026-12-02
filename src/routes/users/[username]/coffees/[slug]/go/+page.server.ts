import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getDb, isOwner } from '#lib/server/db.ts';
import { getCoffeeBySlug } from '#lib/server/coffees.ts';
import { getRoasterWebsite } from '#lib/server/roasterWebsites.ts';
import { creditFor } from '#lib/imageCredit.ts';
import { goTarget, ownerTrustsHost } from '#lib/server/goLink.ts';

// Public, like the coffee page. Only ever goes to a URL stored on this coffee (or its roaster's website).
// The owner's links, and links to a host the owner lists as a roaster website, redirect straight away;
// any other account's link shows a "you're leaving" page first, so our domain can't bounce visitors anywhere (#242).
export const load: PageServerLoad = async ({ params, url, locals }) => {
  params.username; // rerun when the account in the url changes
  if (locals?.sectionBlocked) error(403, 'This section is private'); // the layout load runs alongside this one, not before it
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
  const href = await goTarget(target, site);
  if ((locals?.target && isOwner(locals.target.id)) || ownerTrustsHost(db, href)) redirect(302, href, { external: true });
  return { href, host: new URL(href).host, coffee: coffee.coffee_name, roaster: coffee.roaster };
};
