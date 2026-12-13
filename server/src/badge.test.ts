import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './app.js';
import { AI_TOOL_BADGES, renderBadgeSvg } from './badge.js';
import { loadConfig } from './config.js';
import { createStore } from './store.js';

test('renderBadgeSvg shows honest status + checked date in each locale', () => {
  const en = renderBadgeSvg({ status: 'security', locale: 'en', checkedAt: '2026-12-13T10:00:00Z' });
  assert.match(en, /Security Reviewed · checked 2026-12-13/);
  assert.match(en, /#15803d/);
  const fa = renderBadgeSvg({ status: 'unverified', locale: 'fa', checkedAt: null });
  assert.match(fa, /تأییدنشده/);
  assert.doesNotMatch(fa, /checked/);
  const ar = renderBadgeSvg({ status: 'warning', locale: 'ar', checkedAt: '2026-12-13' });
  assert.match(ar, /تحذير/);
  assert.match(ar, /#b91c1c/);
});

test('AI tool badges cover the 30 reviewed tools as editor-reviewed, not security-reviewed', () => {
  assert.equal(Object.keys(AI_TOOL_BADGES).length, 30);
  assert.equal(AI_TOOL_BADGES['chatgpt'].checkedAt, '2026-12-13');
  // Editorial review must never claim a security review.
  for (const badge of Object.values(AI_TOOL_BADGES)) {
    assert.equal(badge.status, 'editor');
  }
  const en = renderBadgeSvg({ status: 'editor', locale: 'en', checkedAt: '2026-12-13' });
  assert.match(en, /Editor Reviewed · checked 2026-12-13/);
  assert.doesNotMatch(en, /Security Reviewed/);
  assert.match(en, /#0f766e/);
  assert.doesNotMatch(en, /#15803d/);
  assert.match(renderBadgeSvg({ status: 'editor', locale: 'fa', checkedAt: null }), /بررسی ویراستاری/);
  assert.match(renderBadgeSvg({ status: 'editor', locale: 'ar', checkedAt: null }), /مراجعة تحريرية/);
});

test('GET /api/badge/:slug.svg serves dynamic SVG, 404 for unknown', async () => {
  const store = await createStore(':memory:');
  const app = createApp(
    { ...loadConfig({}), botToken: '123456:badge-test', adminToken: 'badge-admin' },
    store,
  );
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const [first] = await store.listApps();
    const res = await fetch(`${base}/api/badge/${first.slug}.svg?lang=en`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /image\/svg\+xml/);
    assert.match(res.headers.get('cache-control') ?? '', /max-age=300/);
    const svg = await res.text();
    assert.match(svg, /MiniBazaar/);
    assert.match(svg, /Security Reviewed|Identity Verified|Unverified|Warning/);

    const ai = await fetch(`${base}/api/badge/ai/chatgpt.svg?lang=fa`);
    assert.equal(ai.status, 200);
    assert.match(await ai.text(), /بررسی ویراستاری/);

    const missing = await fetch(`${base}/api/badge/no-such-app.svg`);
    assert.equal(missing.status, 404);
    const missingAi = await fetch(`${base}/api/badge/ai/nope.svg`);
    assert.equal(missingAi.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});
