// One-time move of the single bean-tracker.db into per-account files (#152).
// Usage: node scripts/migrate-per-account.ts <data dir>   (env: OWNER_USERNAME, ADMIN_PASSWORD_HASH, TOTP_KEY as in production)
const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node scripts/migrate-per-account.ts <data dir>');
  process.exit(1);
}
process.env.DATA_DIR = dir;
const { migrateToPerAccount } = await import('../src/lib/server/migratePerAccount.ts');
console.log(migrateToPerAccount(dir));
