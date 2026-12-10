import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { createDb } from './db.js';
import {
  AuthStore,
  hashPassword,
  normalizeEmail,
  telegramProfileFromWidget,
  verifyGoogleIdToken,
  verifyPassword,
  type JwksFetcher,
} from './auth.js';
import { SQLITE_SCHEMA } from './schema.js';

async function freshAuth(): Promise<AuthStore> {
  const db = createDb({ mode: 'sqlite', sqlitePath: ':memory:' });
  await db.exec(SQLITE_SCHEMA);
  return new AuthStore(db);
}

test('password hashing round-trips and rejects wrong passwords', () => {
  const stored = hashPassword('correct horse battery');
  assert.ok(stored.startsWith('scrypt$'));
  assert.equal(verifyPassword('correct horse battery', stored), true);
  assert.equal(verifyPassword('wrong password', stored), false);
  assert.equal(verifyPassword('correct horse battery', 'garbage'), false);
});

test('normalizeEmail trims, lowercases, rejects junk', () => {
  assert.equal(normalizeEmail('  User@Example.COM '), 'user@example.com');
  assert.equal(normalizeEmail('not-an-email'), null);
  assert.equal(normalizeEmail(42), null);
});

test('telegram widget verification accepts a correctly signed payload', () => {
  const botToken = '123456:test-bot-token';
  const fields: Record<string, string> = {
    id: '777001',
    first_name: 'Nima',
    username: 'madirax',
    auth_date: String(Math.floor(Date.now() / 1000)),
  };
  const checkString = Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secret = createHash('sha256').update(botToken).digest();
  const hash = createHmac('sha256', secret).update(checkString).digest('hex');
  const profile = telegramProfileFromWidget({ ...fields, hash }, botToken);
  assert.equal(profile?.telegramId, 777001);
  assert.equal(profile?.displayName, 'Nima');
  const forged = telegramProfileFromWidget({ ...fields, hash: 'deadbeef' }, botToken);
  assert.equal(forged, null);
});

test('email register/login + session lifecycle', async () => {
  const auth = await freshAuth();
  const registered = await auth.registerWithEmail('a@example.com', 'password-123', 'A');
  assert.ok('user' in registered);
  if (!('user' in registered)) return;
  const dup = await auth.registerWithEmail('a@example.com', 'password-123', 'A');
  assert.ok('error' in dup);
  const loggedIn = await auth.loginWithEmail('a@example.com', 'password-123');
  assert.equal(loggedIn?.id, registered.user.id);
  assert.equal(await auth.loginWithEmail('a@example.com', 'nope-nope'), null);

  const { token } = await auth.createSession(registered.user.id, 'test-agent');
  const sessionUser = await auth.userForSession(token);
  assert.equal(sessionUser?.email, 'a@example.com');
  await auth.deleteSession(token);
  assert.equal(await auth.userForSession(token), null);
});

test('same-email provider identities merge into one account', async () => {
  const auth = await freshAuth();
  const viaGoogle = await auth.findOrCreateUser({
    provider: 'google',
    providerId: 'google-sub-1',
    email: 'same@example.com',
    emailVerified: true,
    displayName: 'Same',
  });
  const viaEmail = await auth.registerWithEmail('same@example.com', 'password-123', '');
  assert.ok('user' in viaEmail);
  if ('user' in viaEmail) assert.equal(viaEmail.user.id, viaGoogle.id);
  const viaTelegram = await auth.findOrCreateUser({
    provider: 'telegram',
    telegramId: 555,
    email: 'same@example.com',
  });
  assert.equal(viaTelegram.id, viaGoogle.id);
  assert.equal(viaTelegram.telegramLinked, true);
  assert.equal(viaTelegram.googleLinked, true);
});

test('linking merges a second account and moves its wishlist', async () => {
  const auth = await freshAuth();
  const main = await auth.findOrCreateUser({ provider: 'telegram', telegramId: 111 });
  const other = await auth.registerWithEmail('other@example.com', 'password-123', 'Other');
  assert.ok('user' in other);
  if (!('user' in other)) return;
  await auth.addWishlist(other.user.id, 'kalameh');
  const linked = await auth.linkIdentity(main.id, {
    provider: 'email',
    email: 'other@example.com',
    emailVerified: true,
  });
  assert.ok('user' in linked);
  if (!('user' in linked)) return;
  assert.equal(linked.user.id, main.id);
  assert.equal(linked.user.email, 'other@example.com');
  assert.deepEqual(await auth.wishlistSlugs(main.id), ['kalameh']);
  const relogin = await auth.loginWithEmail('other@example.com', 'password-123');
  assert.equal(relogin?.id, main.id);
});

test('magic token is single-use and creates a verified user', async () => {
  const auth = await freshAuth();
  const token = await auth.createMagicToken('magic@example.com');
  const user = await auth.consumeMagicToken(token);
  assert.equal(user?.email, 'magic@example.com');
  assert.equal(user?.emailVerified, true);
  assert.equal(await auth.consumeMagicToken(token), null);
});

test('google ID token verification with an injected JWKS', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  const kid = 'test-kid-1';
  const fetcher: JwksFetcher = async () => ({ keys: [{ ...jwk, kid }] });
  const b64 = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = b64({ alg: 'RS256', kid, typ: 'JWT' });
  const payload = b64({
    iss: 'https://accounts.google.com',
    aud: 'client-123',
    sub: 'google-sub-9',
    email: 'g@example.com',
    email_verified: true,
    name: 'G User',
    exp: Math.floor(Date.now() / 1000) + 600,
  });
  const signature = sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString(
    'base64url',
  );
  const claims = await verifyGoogleIdToken(`${header}.${payload}.${signature}`, 'client-123', fetcher);
  assert.equal(claims?.sub, 'google-sub-9');
  assert.equal(claims?.email, 'g@example.com');
  const wrongAud = await verifyGoogleIdToken(`${header}.${payload}.${signature}`, 'other-client', fetcher);
  assert.equal(wrongAud, null);
});
