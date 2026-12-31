import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.ts';
import { requireOwner } from '#lib/server/auth.ts';
import { copySource, type CopySection } from '#lib/server/copySource.ts';
import { copyCoffee } from '#lib/server/copyCoffee.ts';
import { copyRecipe } from '#lib/server/copyRecipe.ts';
import { savePickRules } from '#lib/server/copyPick.ts';
import { OverLimitError } from '#lib/server/accountSize.ts';
import { RecipeError } from '#lib/server/recipes.ts';

const MAX_BYTES = 64 * 1024;
const notFound = () => Response.json({ error: 'Not found' }, { status: 404 });
const bad = (error: string) => Response.json({ error }, { status: 400 });

// Copy a coffee, a recipe or Pick for me rules from someone else's page into the signed-in visitor's own account (#231).
export const POST: RequestHandler = async ({ request, locals }) => {
  requireOwner(locals);
  const text = await request.text(); // the global 64KB cap skips admins, so cap here
  if (text.length > MAX_BYTES) return Response.json({ error: 'Too large' }, { status: 413 });
  let b: Record<string, unknown> | null = null;
  try {
    b = JSON.parse(text);
  } catch {
    /* falls through to the 400 */
  }
  if (!b || typeof b !== 'object') return bad('Bad request');
  const viewer = { id: locals.account!.id, role: locals.account!.role, username: locals.account!.username };
  const done = (out: unknown) => {
    if (out === null) return notFound();
    if (typeof out === 'object' && out && 'conflict' in out) return Response.json(out, { status: 409 });
    return Response.json({ href: (out as { href: string }).href });
  };
  try {
    if (b.kind === 'coffee' || b.kind === 'recipe') {
      if (typeof b.from !== 'string' || typeof b.slug !== 'string') return bad('Bad request');
      const section: CopySection = b.kind === 'coffee' ? 'coffees' : 'recipes';
      const source = copySource(viewer, b.from, section);
      if (!source) return notFound();
      if (b.kind === 'coffee') return done(copyCoffee(viewer, source, b.slug, b.force === true));
      return done(copyRecipe(viewer, source, b.slug, typeof b.name === 'string' ? b.name : undefined));
    }
    if (b.kind === 'pick') {
      const brewer = b.pick === 'brewer'; // `kind` already says what is copied
      const out = savePickRules(getDb(), b.rules, b.name as string, b.replace === true, brewer ? 'brewer' : 'coffee');
      if ('error' in out) return bad(out.error);
      if ('conflict' in out) return done(out);
      return Response.json({ href: `/users/${viewer.username}/pick?${brewer ? 'pick=brewer&' : ''}select=${encodeURIComponent(out.name)}` });
    }
  } catch (e) {
    if (e instanceof OverLimitError || e instanceof RecipeError) return bad(e.message); // ponytail: RecipeError as 400, not a recipe conflict; the pre-check already covers name clashes
    throw e;
  }
  return bad('Unknown kind');
};
