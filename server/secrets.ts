import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

/** Marks a stored value as encrypted, and with which scheme, so plain values from older versions can be told apart. */
const PREFIX = 'enc:v1:';

/** The setting that holds the random salt the encryption key is derived with. Not secret. */
export const SALT_SETTING = 'encryption_salt';

/** The shortest ENCRYPTION_KEY accepted. */
export const MIN_ENCRYPTION_KEY_LENGTH = 16;

export const isEncrypted = (stored: string): boolean => stored.startsWith(PREFIX);

export const newSalt = (): string => randomBytes(16).toString('hex');

/** Turns the ENCRYPTION_KEY passphrase into a 256-bit key. scrypt makes guessing a weak passphrase slow. */
export const deriveKey = (passphrase: string, saltHex: string): Buffer =>
  scryptSync(passphrase, Buffer.from(saltHex, 'hex'), 32);

/** Encrypts with AES-256-GCM: `enc:v1:<iv>:<tag>:<ciphertext>`, each part base64. */
export const encryptSecret = (key: Buffer, plaintext: string): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return PREFIX + [iv, cipher.getAuthTag(), ciphertext].map(b => b.toString('base64')).join(':');
};

/** Decrypts a value from encryptSecret. Throws when it was encrypted with another key or has been altered. */
export const decryptSecret = (key: Buffer, stored: string): string => {
  const parts = stored.slice(PREFIX.length).split(':');
  if (!isEncrypted(stored) || parts.length !== 3) throw new Error('Not an encrypted value.');
  const [iv, tag, ciphertext] = parts.map(p => Buffer.from(p, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
};
