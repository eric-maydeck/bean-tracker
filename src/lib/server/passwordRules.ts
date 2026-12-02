import { PASSWORD_RULES } from '../passwordRules.ts';

export { MIN_PASSWORD } from '../passwordRules.ts';

// Lazy: the dictionaries are several MB, so load them on the first password check, not at boot. Server-only (never imported by a component).
let factory: Promise<import('@zxcvbn-ts/core').ZxcvbnFactory> | undefined;
const load = () =>
  (factory ??= Promise.all([import('@zxcvbn-ts/core'), import('@zxcvbn-ts/language-common'), import('@zxcvbn-ts/language-en')]).then(
    ([core, common, en]) =>
      new core.ZxcvbnFactory({
        dictionary: { ...common.dictionary, ...en.dictionary },
        graphs: common.adjacencyGraphs,
        translations: en.translations
      })
  ));

/** null when the password is acceptable, else a user-facing message naming the failing rule. */
export async function checkPassword(pw: string, inputs: { username?: string | null; name?: string | null }): Promise<string | null> {
  const failed = PASSWORD_RULES.find((r) => !r.test(pw));
  if (failed) return failed.fix;
  const own = [inputs.username, inputs.name].map((s) => s?.trim().toLowerCase()).filter((s): s is string => !!s);
  const lower = pw.toLowerCase();
  // a 1-2 letter name would block nearly every password
  if (own.some((s) => s.length >= 3 && lower.includes(s))) return "Don't include your username or name";
  const r = (await load()).check(pw, own);
  if (r.score >= 3) return null;
  const hint = r.feedback.warning || r.feedback.suggestions[0];
  return hint ? `Pick a stronger password: ${hint}` : 'Pick a stronger password';
}
