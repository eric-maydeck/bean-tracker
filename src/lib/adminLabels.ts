/** Log wording shared by the /admin Log tab and an account's Activity section. */
export const AUDIT_ACTION: Record<string, string> = {
  view_as_start: 'Started viewing as', view_as_stop: 'Stopped viewing as', view_as_write: 'Made a change while viewing as', role: 'Changed role', disable: 'Disabled', enable: 'Enabled',
  delete: 'Deleted', restore: 'Restored', purge: 'Purged', export: 'Exported data', import: 'Imported data', import_undo: 'Undid an import', reset_link: 'Made a reset link',
  mfa_off: 'Turned off two-step sign-in', discord_unlink: 'Unlinked Discord', visibility: 'Changed visibility', limits: 'Changed limits',
  invite: 'Made an invite', invite_revoke: 'Revoked an invite', signup_mode: 'Changed sign-up mode', name_release: 'Released a username',
  trusted_host_add: 'Added a trusted site', trusted_host_remove: 'Removed a trusted site', audit_export: 'Exported the log', bq_export: 'Exported to BQ'
};

// Sentence-style labels for detail keys; an unknown key falls back to its words with the first capitalized.
const DETAIL_KEY: Record<string, string> = {
  old_role: 'Old role', new_role: 'New role', size_limit_mb: 'Size limit (MB)', search_cap: 'Searches a month', released_account_id: 'Account id', host: 'Site', help_off: 'Help off', reason: 'Reason', newBeans: 'New beans'
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const detailValue = (k: string, v: unknown): string =>
  typeof v === 'boolean' ? (v ? 'Yes' : 'No') :
  Array.isArray(v) ? v.map((x) => String(x).replaceAll('_', ' ')).join(', ')
  : typeof v === 'string' && k !== 'host' && k !== 'path' ? cap(v.replaceAll('_', ' '))
  : String(v);
export const auditDetailText = (d: Record<string, unknown>): string =>
  Object.entries(d).map(([k, v]) => `${DETAIL_KEY[k] ?? cap(k.replaceAll('_', ' '))}: ${detailValue(k, v)}`).join(' · ');
