import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { encryptionKeyFrom, ConfigError } from './config';
import { backupDb, openDb, type Db } from './db';
import { decryptSecret, deriveKey, encryptSecret, isEncrypted, newSalt } from './secrets';
import { createStore } from './store';
import { newStore } from './testHelpers';

const KEY = 'a-long-enough-passphrase';
const OTHER_KEY = 'a-different-passphrase';
const OCTOPUS_KEY = 'sk_live_abcdefgh1234wxyz';
const ANTHROPIC_KEY = 'sk-ant-secret-key-9999';
const MYENERGI_KEY = 'myenergi-secret';

const stored = (db: Db, key: string): string | null =>
  (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;

const saveAllKeys = (store: ReturnType<typeof createStore>): void => {
  store.saveCredentials({ apiKey: OCTOPUS_KEY, accountNumber: 'A-1234', anthropicApiKey: ANTHROPIC_KEY });
  store.saveMyEnergiCredentials({ serial: '777', apiKey: MYENERGI_KEY, zappiSerial: null });
};

describe('secrets', () => {
  it('round-trips, with a fresh IV each time, and rejects the wrong key or an altered value', () => {
    const salt = newSalt();
    const key = deriveKey(KEY, salt);
    const a = encryptSecret(key, OCTOPUS_KEY);
    const b = encryptSecret(key, OCTOPUS_KEY);
    expect(isEncrypted(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(a).not.toContain(OCTOPUS_KEY);
    expect(decryptSecret(key, a)).toBe(OCTOPUS_KEY);
    expect(() => decryptSecret(deriveKey(OTHER_KEY, salt), a)).toThrow();
    expect(() => decryptSecret(key, a.slice(0, -4) + 'AAAA')).toThrow();
  });

  it('reads ENCRYPTION_KEY, and refuses one that is too short', () => {
    expect(encryptionKeyFrom({})).toBeNull();
    expect(encryptionKeyFrom({ ENCRYPTION_KEY: '  ' })).toBeNull();
    expect(encryptionKeyFrom({ ENCRYPTION_KEY: ` ${KEY} ` })).toBe(KEY);
    expect(() => encryptionKeyFrom({ ENCRYPTION_KEY: 'short' })).toThrow(ConfigError);
  });
});

describe('store encryption', () => {
  it('stores keys as plain text without an encryption key, as before', () => {
    const db = openDb(':memory:');
    const store = createStore(db);
    saveAllKeys(store);
    expect(store.encrypting).toBe(false);
    expect(stored(db, 'octopus_api_key')).toBe(OCTOPUS_KEY);
  });

  it('encrypts keys with an encryption key, and reads them back', () => {
    const db = openDb(':memory:');
    const store = createStore(db, { encryptionKey: KEY });
    saveAllKeys(store);
    const secret = store.getSessionSecret();

    for (const setting of ['octopus_api_key', 'anthropic_api_key', 'myenergi_api_key', 'session_secret']) {
      expect(isEncrypted(stored(db, setting)!)).toBe(true);
    }
    // Things that aren't secret stay readable.
    expect(stored(db, 'account_number')).toBe('A-1234');
    expect(stored(db, 'myenergi_serial')).toBe('777');

    const reopened = createStore(db, { encryptionKey: KEY });
    expect(reopened.getCredentials()).toEqual({ apiKey: OCTOPUS_KEY, accountNumber: 'A-1234', anthropicApiKey: ANTHROPIC_KEY });
    expect(reopened.getMyEnergiCredentials()?.apiKey).toBe(MYENERGI_KEY);
    expect(reopened.getSessionSecret()).toBe(secret);
  });

  it('encrypts keys saved before the encryption key was set, when it starts', () => {
    const db = openDb(':memory:');
    const plain = createStore(db);
    saveAllKeys(plain);
    plain.getSessionSecret();

    const lines: string[] = [];
    const store = createStore(db, { encryptionKey: KEY, log: line => lines.push(line) });
    expect(lines).toEqual(['Encrypted 4 saved secrets with ENCRYPTION_KEY.']);
    expect(isEncrypted(stored(db, 'octopus_api_key')!)).toBe(true);
    expect(store.getCredentials()?.apiKey).toBe(OCTOPUS_KEY);

    // Starting again has nothing more to do.
    lines.length = 0;
    createStore(db, { encryptionKey: KEY, log: line => lines.push(line) });
    expect(lines).toEqual([]);
  });

  it('ignores keys it cannot decrypt, says so, and lets them be entered again', () => {
    const db = openDb(':memory:');
    saveAllKeys(createStore(db, { encryptionKey: KEY }));
    const encrypted = stored(db, 'octopus_api_key');

    for (const encryptionKey of [OTHER_KEY, null]) {
      const lines: string[] = [];
      const store = createStore(db, { encryptionKey, log: line => lines.push(line) });
      expect(store.getCredentials()).toBeNull();
      expect(store.getAnthropicApiKey()).toBeNull();
      expect(store.getMyEnergiCredentials()).toBeNull();
      expect(lines).toHaveLength(3);
      expect(lines[0]).toMatch(/^The Octopus API key saved in the database (can't be decrypted|is encrypted, but ENCRYPTION_KEY is not set)/);
    }
    // Nothing was thrown away: the right key still reads it.
    expect(stored(db, 'octopus_api_key')).toBe(encrypted);
    expect(createStore(db, { encryptionKey: KEY }).getCredentials()?.apiKey).toBe(OCTOPUS_KEY);

    const replaced = createStore(db, { encryptionKey: OTHER_KEY });
    replaced.saveCredentials({ apiKey: 'sk_live_new' });
    expect(createStore(db, { encryptionKey: OTHER_KEY }).getCredentials()?.apiKey).toBe('sk_live_new');
  });

  it('replaces a session secret it cannot decrypt', () => {
    const db = openDb(':memory:');
    const first = createStore(db, { encryptionKey: KEY }).getSessionSecret();
    const second = createStore(db, { encryptionKey: OTHER_KEY }).getSessionSecret();
    expect(second).not.toBe(first);
    expect(createStore(db, { encryptionKey: OTHER_KEY }).getSessionSecret()).toBe(second);
  });
});

describe('backupDb', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('copies a database that is open and being written into one file, and never overwrites', () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'octopus-backup-'));
    const live = openDb(path.join(dir, 'live.db'));
    const store = createStore(live, { encryptionKey: KEY });
    saveAllKeys(store);

    // The backup is made through a second, read-only connection, as the backup script does.
    const reader = new DatabaseSync(path.join(dir, 'live.db'), { readOnly: true });
    const outFile = path.join(dir, 'backups', 'copy.db');
    backupDb(reader, outFile);
    expect(() => backupDb(reader, outFile)).toThrow(/already exists/);
    reader.close();
    live.close();

    const copy = openDb(outFile);
    expect(createStore(copy, { encryptionKey: KEY }).getCredentials()?.apiKey).toBe(OCTOPUS_KEY);
    copy.close();
  });
});

describe('gas meter units', () => {
  it("keeps each meter's unit, updating it from each sync and forgetting it when Octopus no longer knows", () => {
    const store = newStore();
    expect(store.gasMeterUnits()).toEqual({});

    store.saveGasMeterUnits({ OLD: 'kwh', NEW: null });
    store.saveGasMeterUnits({ NEW: 'm3' });
    expect(store.gasMeterUnits()).toEqual({ OLD: 'kwh', NEW: 'm3' });

    store.saveGasMeterUnits({ OLD: null });
    expect(store.gasMeterUnits()).toEqual({ NEW: 'm3' });
  });
});
