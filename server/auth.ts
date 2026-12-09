import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

export const SESSION_COOKIE = 'oei_session';
/** Lets a visitor into the demo. Separate from the real session, so one can never stand in for the other. */
export const DEMO_COOKIE = 'oei_demo';
export const SESSION_DAYS = 30;
export const MAX_LOGIN_FAILURES = 10;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface AuthOptions {
  username: string;
  password: string;
  /** Random per-install key that signs the session cookie. */
  secret: string;
  now?: () => number;
  /** The cookie that holds the session. */
  cookieName?: string;
}

const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();

/** Compares two strings in constant time by comparing their SHA-256 digests. */
const safeEqual = (a: string, b: string): boolean => timingSafeEqual(sha256(a), sha256(b));

/** Whether the request came over HTTPS, directly or through a reverse proxy that says so. */
const isHttps = (c: Context): boolean => {
  const forwarded = c.req.header('x-forwarded-proto')?.split(',')[0].trim().toLowerCase();
  if (forwarded) return forwarded === 'https';
  return new URL(c.req.url).protocol === 'https:';
};

export const createAuth = ({ username, password, secret, now = Date.now, cookieName = SESSION_COOKIE }: AuthOptions) => {
  // Part of what is signed, so changing the username or password signs everyone out.
  const credentialDigest = sha256(`${username}:${password}`).toString('hex');

  const sign = (expiresMs: number): string =>
    createHmac('sha256', secret).update(`${expiresMs}${credentialDigest}`).digest('base64url');

  const isValidToken = (token: string | undefined): boolean => {
    if (!token) return false;
    const dot = token.indexOf('.');
    if (dot < 1) return false;
    const expiresText = token.slice(0, dot);
    if (!/^\d+$/.test(expiresText)) return false;
    const expires = Number(expiresText);
    if (!Number.isSafeInteger(expires) || expires <= now()) return false;
    const given = Buffer.from(token.slice(dot + 1));
    const expected = Buffer.from(sign(expires));
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  /** Failed sign-in times per client address, newest last. */
  const failures = new Map<string, number[]>();

  const recentFailures = (client: string): number[] => {
    const cutoff = now() - LOGIN_WINDOW_MS;
    const recent = (failures.get(client) ?? []).filter(t => t > cutoff);
    if (recent.length > 0) failures.set(client, recent);
    else failures.delete(client);
    return recent;
  };

  return {
    verifyCredentials: (givenUser: string, givenPassword: string): boolean => {
      // Both are always compared, so timing doesn't reveal which one was wrong.
      const userOk = safeEqual(givenUser, username);
      const passwordOk = safeEqual(givenPassword, password);
      return userOk && passwordOk;
    },

    isSignedIn: (c: Context): boolean => isValidToken(getCookie(c, cookieName)),

    startSession: (c: Context): void => {
      const expires = now() + SESSION_DAYS * DAY_MS;
      setCookie(c, cookieName, `${expires}.${sign(expires)}`, {
        httpOnly: true,
        sameSite: 'Strict',
        path: '/',
        secure: isHttps(c),
        expires: new Date(expires),
      });
    },

    endSession: (c: Context): void => {
      deleteCookie(c, cookieName, { path: '/', secure: isHttps(c) });
    },

    isLockedOut: (client: string): boolean => recentFailures(client).length >= MAX_LOGIN_FAILURES,
    recordFailure: (client: string): void => {
      failures.set(client, [...recentFailures(client), now()]);
    },
    clearFailures: (client: string): void => void failures.delete(client),
  };
};

export type Auth = ReturnType<typeof createAuth>;

/** Rejects requests that have no valid session cookie. */
export const requireSession =
  (auth: Auth): MiddlewareHandler =>
  async (c, next) => {
    if (!auth.isSignedIn(c)) return c.json({ error: 'Not signed in' }, 401);
    await next();
  };
