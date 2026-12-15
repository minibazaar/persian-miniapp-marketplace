import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { createDb } from './db.js';
import {
  AuthStore,
  hashPassword,
  normalizeEmail,
  telegramProfileFromInitData,
  telegramProfileFromWidget,
  verifyGoogleIdToken,
  verifyPassword,
  type JwksFetcher,
} from './auth.js';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import { validateInitData } from './security.js';
import { SQLITE_SCHEMA } from './schema.js';
import { createStore } from './store.js';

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

test('telegram widget verification rejects stale, future and incomplete payloads', () => {
  const botToken = '123456:test-bot-token';
  const now = Math.floor(Date.now() / 1000);
  const sign = (fields: Record<string, string>): Record<string, string> => {
    const checkString = Object.entries(fields)
      .map(([k, v]) => `${k}=${v}`)
      .sort()
      .join('\n');
    const secret = createHash('sha256').update(botToken).digest();
    const hash = createHmac('sha256', secret).update(checkString).digest('hex');
    return { ...fields, hash };
  };
  const base = { id: '777001', first_name: 'Nima' };
  // Stale: correctly signed but 25h old.
  assert.equal(
    telegramProfileFromWidget(sign({ ...base, auth_date: String(now - 25 * 3600) }), botToken),
    null,
  );
  // Future: correctly signed but stamped an hour ahead.
  assert.equal(
    telegramProfileFromWidget(sign({ ...base, auth_date: String(now + 3600) }), botToken),
    null,
  );
  // Missing auth_date / missing id / missing hash.
  assert.equal(telegramProfileFromWidget(sign({ ...base }), botToken), null);
  assert.equal(
    telegramProfileFromWidget(sign({ first_name: 'Nima', auth_date: String(now) }), botToken),
    null,
  );
  assert.equal(telegramProfileFromWidget({ ...base, auth_date: String(now) }, botToken), null);
  // Signed with a different bot token.
  const foreign = sign({ ...base, auth_date: String(now) });
  assert.equal(telegramProfileFromWidget(foreign, '999999:other-token'), null);
});

// ---------------------------------------------------------------------
// Telegram Mini App initData
// ---------------------------------------------------------------------

const TEST_BOT_TOKEN = '123456:test-bot-token';

function signInitData(
  fields: Record<string, string>,
  options: { includeSignatureInHash?: boolean } = {},
): string {
  const entries = Object.entries(fields).filter(
    ([key]) => options.includeSignatureInHash !== false || key !== 'signature',
  );
  const checkString = entries
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(TEST_BOT_TOKEN).digest();
  const hash = createHmac('sha256', secret).update(checkString).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

function initDataFields(authDate: number): Record<string, string> {
  return {
    query_id: 'AAE1testquery',
    user: JSON.stringify({
      id: 777001,
      first_name: 'Nima',
      last_name: 'M',
      username: 'madirax',
      language_code: 'fa',
      photo_url: 'https://t.me/i/userpic/320/test.jpg',
    }),
    auth_date: String(authDate),
  };
}

test('initData validation accepts a correctly signed payload', () => {
  const now = Math.floor(Date.now() / 1000);
  const initData = signInitData(initDataFields(now));
  const validation = validateInitData(initData, TEST_BOT_TOKEN);
  assert.equal(validation.valid, true);
  assert.equal(validation.userId, 777001);
  const profile = telegramProfileFromInitData(initData, TEST_BOT_TOKEN);
  assert.equal(profile?.telegramId, 777001);
  assert.equal(profile?.displayName, 'Nima M');
  assert.equal(profile?.username, 'madirax');
  assert.equal(profile?.locale, 'fa');
});

test('initData validation rejects tampering, staleness and missing fields', () => {
  const now = Math.floor(Date.now() / 1000);
  const good = signInitData(initDataFields(now));

  // Tampered user id after signing.
  const tampered = good.replace('777001', '777002');
  assert.equal(validateInitData(tampered, TEST_BOT_TOKEN).valid, false);
  assert.equal(telegramProfileFromInitData(tampered, TEST_BOT_TOKEN), null);

  // Wrong bot token.
  assert.equal(validateInitData(good, '999999:other-token').valid, false);

  // Stale auth_date (25h) and future auth_date (+1h), both well-signed.
  assert.equal(validateInitData(signInitData(initDataFields(now - 25 * 3600)), TEST_BOT_TOKEN).valid, false);
  assert.equal(validateInitData(signInitData(initDataFields(now + 3600)), TEST_BOT_TOKEN).valid, false);

  // Missing hash / missing auth_date / empty payload.
  const noHash = new URLSearchParams(initDataFields(now)).toString();
  assert.equal(validateInitData(noHash, TEST_BOT_TOKEN).valid, false);
  const noDate = signInitData({ user: initDataFields(now).user });
  assert.equal(validateInitData(noDate, TEST_BOT_TOKEN).valid, false);
  assert.equal(validateInitData('', TEST_BOT_TOKEN).valid, false);
  assert.equal(validateInitData(good, '').valid, false);

  // Valid hash but no user field: no profile, so no session can issue.
  const noUser = signInitData({ query_id: 'AAE1x', auth_date: String(now) });
  assert.equal(validateInitData(noUser, TEST_BOT_TOKEN).valid, true);
  assert.equal(telegramProfileFromInitData(noUser, TEST_BOT_TOKEN), null);

  // Valid hash but malformed user JSON: no profile.
  const badUser = signInitData({ user: '{not json', auth_date: String(now) });
  assert.equal(telegramProfileFromInitData(badUser, TEST_BOT_TOKEN), null);
});

test('initData validation accepts Bot API 8.0 signature-field payloads', () => {
  const now = Math.floor(Date.now() / 1000);
  const withSignature = { ...initDataFields(now), signature: 'dGVzdC1zaWduYXR1cmU' };
  // Hash computed over all fields including signature (Telegram HMAC section).
  assert.equal(validateInitData(signInitData(withSignature), TEST_BOT_TOKEN).valid, true);
  // Hash computed excluding signature (Telegram third-party section).
  assert.equal(
    validateInitData(signInitData(withSignature, { includeSignatureInHash: false }), TEST_BOT_TOKEN).valid,
    true,
  );
  // Tampering still fails with a signature field present.
  const tampered = signInitData(withSignature).replace('777001', '777002');
  assert.equal(validateInitData(tampered, TEST_BOT_TOKEN).valid, false);
});

test('telegram auth endpoints issue a session only for valid payloads', async () => {
  const config: Config = {
    ...loadConfig({}),
    botToken: TEST_BOT_TOKEN,
    analyticsSalt: 'telegram-auth-test-salt',
  };
  const store = await createStore(':memory:');
  const app = createApp(config, store);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const post = (path: string, body: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  try {
    const now = Math.floor(Date.now() / 1000);

    // Valid initData → 200, session cookie + token, Telegram-linked user.
    const okInit = await post('/api/auth/telegram/initdata', {
      initData: signInitData(initDataFields(now)),
    });
    assert.equal(okInit.status, 200);
    assert.match(okInit.headers.get('set-cookie') ?? '', /mb_session=/);
    const okInitBody = (await okInit.json()) as {
      token: string;
      user: { telegramId: number; telegramLinked: boolean };
    };
    assert.ok(okInitBody.token);
    assert.equal(okInitBody.user.telegramId, 777001);
    assert.equal(okInitBody.user.telegramLinked, true);

    // The issued session resolves via /me.
    const me = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { authorization: `Bearer ${okInitBody.token}` },
    });
    assert.equal(((await me.json()) as { user: { id: number } }).user.id > 0, true);

    // Tampered initData → 401 and no session cookie.
    const badInit = await post('/api/auth/telegram/initdata', {
      initData: signInitData(initDataFields(now)).replace('777001', '777002'),
    });
    assert.equal(badInit.status, 401);
    assert.equal(badInit.headers.get('set-cookie'), null);

    // Stale initData → 401.
    const staleInit = await post('/api/auth/telegram/initdata', {
      initData: signInitData(initDataFields(now - 25 * 3600)),
    });
    assert.equal(staleInit.status, 401);

    // Valid widget payload → 200 with session.
    const widgetFields = {
      id: '777001',
      first_name: 'Nima',
      username: 'madirax',
      auth_date: String(now),
    };
    const widgetCheck = Object.entries(widgetFields)
      .map(([k, v]) => `${k}=${v}`)
      .sort()
      .join('\n');
    const widgetSecret = createHash('sha256').update(TEST_BOT_TOKEN).digest();
    const widgetHash = createHmac('sha256', widgetSecret).update(widgetCheck).digest('hex');
    const okWidget = await post('/api/auth/telegram/widget', { ...widgetFields, hash: widgetHash });
    assert.equal(okWidget.status, 200);
    assert.match(okWidget.headers.get('set-cookie') ?? '', /mb_session=/);

    // Forged widget payload → 401, no session.
    const badWidget = await post('/api/auth/telegram/widget', {
      ...widgetFields,
      hash: 'deadbeef'.repeat(8),
    });
    assert.equal(badWidget.status, 401);
    assert.equal(badWidget.headers.get('set-cookie'), null);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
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

test('verified same-email provider merges; email registration cannot take over', async () => {
  const auth = await freshAuth();
  const viaGoogle = await auth.findOrCreateUser({
    provider: 'google',
    providerId: 'google-sub-1',
    email: 'same@example.com',
    emailVerified: true,
    displayName: 'Same',
  });
  // Unauthenticated registration with the victim's email must not
  // set a password on (or return a session for) the Google account.
  const viaEmail = await auth.registerWithEmail('same@example.com', 'attacker-pass-1', '');
  assert.ok('error' in viaEmail);
  assert.equal(await auth.loginWithEmail('same@example.com', 'attacker-pass-1'), null);
  // Unverified email assertion does not identify the account either.
  const viaTelegram = await auth.findOrCreateUser({
    provider: 'telegram',
    telegramId: 555,
    email: 'same@example.com',
  });
  assert.notEqual(viaTelegram.id, viaGoogle.id);
  // Verified provider email still merges into the same account.
  const viaApple = await auth.findOrCreateUser({
    provider: 'apple',
    providerId: 'apple-sub-1',
    email: 'same@example.com',
    emailVerified: true,
  });
  assert.equal(viaApple.id, viaGoogle.id);
});

test('unverified email linking cannot merge/delete another account; verified can', async () => {
  const auth = await freshAuth();
  const main = await auth.findOrCreateUser({ provider: 'telegram', telegramId: 111 });
  const other = await auth.registerWithEmail('other@example.com', 'password-123', 'Other');
  assert.ok('user' in other);
  if (!('user' in other)) return;
  await auth.addWishlist(other.user.id, 'kalameh');
  const attack = await auth.linkIdentity(main.id, {
    provider: 'email',
    email: 'other@example.com',
  });
  assert.ok('error' in attack);
  assert.ok(await auth.getUser(other.user.id));
  const linked = await auth.linkIdentity(main.id, {
    provider: 'email',
    email: 'other@example.com',
    emailVerified: true,
  });
  assert.ok('user' in linked);
  if (!('user' in linked)) return;
  assert.equal(linked.user.id, main.id);
  assert.equal(linked.user.email, 'other@example.com');
  // The unverified-email account is NOT merged: its wishlist and
  // password (possibly a pre-hijack plant) never move to the
  // verified claimant, and the old password no longer logs in.
  assert.deepEqual(await auth.wishlistSlugs(main.id), []);
  assert.equal(await auth.loginWithEmail('other@example.com', 'password-123'), null);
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
