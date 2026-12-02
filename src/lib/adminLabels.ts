/** Log wording shared by the /admin Log tab and an account's Activity section. */
export const AUDIT_ACTION: Record<string, string> = {
  view_as_start: 'Started viewing as', view_as_stop: 'Stopped viewing as', role: 'Changed role', disable: 'Disabled', enable: 'Enabled',
  delete: 'Deleted', restore: 'Restored', purge: 'Purged', export: 'Exported data', import: 'Imported data', reset_link: 'Made a reset link',
  mfa_off: 'Turned off two-step sign-in', discord_unlink: 'Unlinked Discord', visibility: 'Changed visibility', limits: 'Changed limits',
  invite: 'Made an invite', invite_revoke: 'Revoked an invite', signup_mode: 'Changed sign-up mode', name_release: 'Released a username',
  trusted_host_add: 'Added a trusted site', trusted_host_remove: 'Removed a trusted site', audit_export: 'Exported the log'
};

export const auditDetailText = (d: Record<string, unknown>): string =>
  Object.entries(d).map(([k, v]) => `${k.replaceAll('_', ' ')}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · ');
