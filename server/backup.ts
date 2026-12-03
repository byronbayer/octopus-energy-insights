/**
 * Backs up the database to one file while the app keeps running.
 *
 *   pnpm backup [<file>]                                              (development)
 *   docker compose exec octopus-insights node dist/server/backup.js   (Docker)
 *
 * Without a file, the backup goes in the data folder's backups folder, named by the time it was made.
 */
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dataPaths } from './config';
import { backupDb } from './db';
import { isEncrypted } from './secrets';

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const { dataDir, dbPath } = dataPaths();
if (!existsSync(dbPath)) fail(`There is no database at ${dbPath}. Set DATA_DIR to the folder it is in.`);

const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
// pnpm passes a `--` before the arguments through to the script, so skip it.
const [fileArg] = process.argv.slice(2).filter(arg => arg !== '--');
const outFile = path.resolve(fileArg ?? path.join(dataDir, 'backups', `octopus-insights-${stamp}Z.db`));

const db = new DatabaseSync(dbPath, { readOnly: true });
try {
  backupDb(db, outFile);
  const plainKeys = (
    db.prepare("SELECT value FROM settings WHERE key IN ('octopus_api_key', 'anthropic_api_key', 'myenergi_api_key')").all() as Array<{
      value: string;
    }>
  ).filter(row => !isEncrypted(row.value)).length;
  const megabytes = (statSync(outFile).size / 1024 / 1024).toFixed(1);
  console.log(`Backed up to ${outFile} (${megabytes} MB).`);
  console.log(
    plainKeys > 0
      ? 'It holds your API keys as plain text, so keep it as safe as a password file.'
      : 'Its API keys are encrypted: restoring it needs the same ENCRYPTION_KEY, or the keys entered again in Settings.',
  );
} catch (e) {
  fail(`The backup failed: ${e instanceof Error ? e.message : String(e)}`);
} finally {
  db.close();
}
