// Composition rules, shared by the live checklist (browser) and the server check. No zxcvbn here: that stays server-only.
export const MIN_PASSWORD = 12;
export const PASSWORD_RULES: { text: string; fix: string; test: (pw: string) => boolean }[] = [
  { text: `${MIN_PASSWORD} characters or more`, fix: `Use at least ${MIN_PASSWORD} characters`, test: (pw) => pw.length >= MIN_PASSWORD },
  { text: 'An uppercase letter', fix: 'Add an uppercase letter', test: (pw) => /\p{Lu}/u.test(pw) },
  { text: 'A lowercase letter', fix: 'Add a lowercase letter', test: (pw) => /\p{Ll}/u.test(pw) },
  { text: 'A number', fix: 'Add a number', test: (pw) => /\p{N}/u.test(pw) },
  { text: 'A symbol', fix: 'Add a symbol', test: (pw) => /[^\p{L}\p{N}]/u.test(pw) }
];
/** The server-only strength rule's checklist label; the server's refusal starts with it (`Hard to guess: <reason>`). */
export const GUESS_RULE = 'Hard to guess';
