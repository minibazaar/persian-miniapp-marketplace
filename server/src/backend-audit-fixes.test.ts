import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import {
  SemanticSearchService,
  type EmbeddingProvider,
  type SemanticSearch,
  type VectorStore,
} from './semantic-search.js';
import {
  createStore,
  DuplicateReviewError,
  DuplicateUsernameError,
  SlotFullError,
  type MiniBazaarStore,
} from './store.js';

// Regression tests for the 15 Dec 2026 Mongo-cutover backend audit:
// latency (parallel queries + security-context cache + single-fetch
// hybrid search), premium-slot oversell race, malformed/oversized
// JSON, silent invalid filters, missing HSTS/CSP, duplicate
// submission/review races.

function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), analyticsSalt: 'audit-test-salt', ...overrides };
}

async function startServer(
  store: MiniBazaarStore,
  deps: Parameters<typeof createApp>[2] = {},
  config: Config = testConfig(),
) {
  const server = createApp(config, store, deps).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function withStore(fn: (store: MiniBazaarStore) => Promise<void>): Promise<void> {
  const store = await createStore(':memory:');
  try {
    await fn(store);
  } finally {
    await store.close();
  }
}

function heroPayment(store: MiniBazaarStore, slug: string, memo: string) {
  return store.createPayment({
    appSlug: slug,
    packageId: 'hero',
    method: 'stars',
    amount: 1000,
    currency: 'XTR',
    memo,
    demo: false,
  });
}

test('malformed JSON is 400 and oversized body is 413, not 500', async () => {
  await withStore(async (store) => {
    const server = await startServer(store);
    try {
      const malformed = await fetch(`${server.baseUrl}/api/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not json}',
      });
      assert.equal(malformed.status, 400);
      assert.equal((await malformed.json()).error, 'invalid_json');

      const oversized = await fetch(`${server.baseUrl}/api/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'x'.repeat(300 * 1024) }),
      });
      assert.equal(oversized.status, 413);
      assert.equal((await oversized.json()).error, 'payload_too_large');
    } finally {
      await server.close();
    }
  });
});

test('invalid catalog filters are 400; unknown category stays empty 200', async () => {
  await withStore(async (store) => {
    const server = await startServer(store);
    try {
      for (const [path, error] of [
        ['/api/apps?origin=iranian', 'invalid_origin'],
        ['/api/apps?sort=rating', 'invalid_sort'],
        ['/api/apps?lang=persian!', 'invalid_lang'],
        ['/api/apps?supportsPersian=maybe', 'invalid_filter'],
        ['/api/apps?full=yes', 'invalid_filter'],
        ['/api/apps?origin=iran&origin=global', 'invalid_filter'],
        ['/api/categories?lang=fa!', 'invalid_filter'],
      ] as const) {
        const res = await fetch(`${server.baseUrl}${path}`);
        assert.equal(res.status, 400, path);
        assert.equal((await res.json()).error, error, path);
      }
      const ok = await fetch(`${server.baseUrl}/api/apps?origin=iran&sort=new&lang=fa`);
      assert.equal(ok.status, 200);
      const unknownCategory = await fetch(
        `${server.baseUrl}/api/apps?category=${encodeURIComponent('دسته ناموجود')}`,
      );
      assert.equal(unknownCategory.status, 200);
      assert.deepEqual((await unknownCategory.json()).apps, []);
    } finally {
      await server.close();
    }
  });
});

test('API sends CSP always and HSTS only over HTTPS', async () => {
  await withStore(async (store) => {
    const server = await startServer(store);
    try {
      const plain = await fetch(`${server.baseUrl}/api/health`);
      assert.match(plain.headers.get('content-security-policy') ?? '', /default-src 'none'/);
      assert.equal(plain.headers.get('strict-transport-security'), null);

      const proxied = await fetch(`${server.baseUrl}/api/health`, {
        headers: { 'x-forwarded-proto': 'https' },
      });
      assert.match(
        proxied.headers.get('strict-transport-security') ?? '',
        /max-age=31536000/,
      );
    } finally {
      await server.close();
    }
  });
});

test('concurrent checkouts for the last hero slot: exactly one reserves', async () => {
  await withStore(async (store) => {
    const apps = await store.listApps({});
    const { remaining } = (await store.slotAvailability()).hero;
    // Reserve all but one slot.
    for (let i = 0; i < remaining - 1; i += 1) {
      await heroPayment(store, apps[i].slug, `fill-${i}`);
    }
    const contenders = [apps[remaining - 1].slug, apps[remaining].slug];
    const results = await Promise.allSettled(
      contenders.map((slug, i) => heroPayment(store, slug, `race-${i}`)),
    );
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok(
      rejected[0].status === 'rejected' && rejected[0].reason instanceof SlotFullError,
    );
    assert.equal((await store.slotAvailability()).hero.remaining, 0);
    // A further checkout is refused at creation, no row created.
    await assert.rejects(
      heroPayment(store, apps[remaining + 1].slug, 'too-late'),
      SlotFullError,
    );
  });
});

test('slot-full checkout over HTTP is 409 slot_full', async () => {
  await withStore(async (store) => {
    const apps = await store.listApps({});
    const { remaining } = (await store.slotAvailability()).hero;
    for (let i = 0; i < remaining; i += 1) {
      await heroPayment(store, apps[i].slug, `http-fill-${i}`);
    }
    const server = await startServer(store);
    try {
      const res = await fetch(`${server.baseUrl}/api/payments/ton-intent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appSlug: apps[remaining].slug, packageId: 'hero' }),
      });
      assert.equal(res.status, 409);
      assert.equal((await res.json()).error, 'slot_full');
    } finally {
      await server.close();
    }
  });
});

test('confirmation recheck: stale reservation loses, no grant, payment failed', async () => {
  await withStore(async (store) => {
    const apps = await store.listApps({});
    const stale = await heroPayment(store, apps[0].slug, 'stale-reservation');
    // Age the pending intent past the 60-minute reservation window.
    const rootDb = (store as unknown as { rootDb: { run: Function } }).rootDb;
    await rootDb.run('UPDATE payments SET created_at = ? WHERE id = ?', [
      new Date(Date.now() - 61 * 60 * 1000).toISOString(),
      stale.id,
    ]);
    // Newer checkouts take every hero slot.
    const { remaining } = (await store.slotAvailability()).hero;
    const winners = [];
    for (let i = 0; i < remaining; i += 1) {
      winners.push(await heroPayment(store, apps[i + 1].slug, `winner-${i}`));
    }
    // The stale payer settles late: capacity recheck must refuse
    // the grant instead of overselling.
    const loser = await store.confirmPaidPayment(stale.id, 'provider-ref-loser');
    assert.equal(loser?.slotFull, true);
    assert.equal(loser?.payment.status, 'failed');
    assert.equal(loser?.payment.providerRef, 'provider-ref-loser');
    const loserApp = await store.getApp(apps[0].slug);
    assert.ok(!loserApp?.heroUntil || Date.parse(loserApp.heroUntil) <= Date.now());
    // Winners still confirm and grant exactly the slot limit.
    for (const winner of winners) {
      const confirmed = await store.confirmPaidPayment(winner.id, `ref-${winner.id}`);
      assert.equal(confirmed?.payment.status, 'paid');
      assert.ok(confirmed?.app?.heroUntil);
    }
    // Re-confirming the loser never grants.
    assert.equal(await store.confirmPaidPayment(stale.id, 'provider-ref-loser'), null);
  });
});

test('concurrent duplicate submissions and reviews: exactly one lands', async () => {
  await withStore(async (store) => {
    const category = (await store.listCategories())[0].name;
    const submission = {
      name: 'Race Bot',
      username: 'race_bot_test',
      link: 'https://t.me/race_bot_test',
      category,
      description: 'A test app.',
      contact: '@tester',
      origin: 'iran' as const,
      supportsPersian: true,
      languages: 'fa',
      nameAr: '',
      descriptionAr: '',
      nameEn: 'Race Bot',
      screenshots: [],
      submitterTgId: null,
    };
    const submissions = await Promise.allSettled([
      store.createSubmission(submission),
      store.createSubmission(submission),
    ]);
    assert.equal(submissions.filter((r) => r.status === 'fulfilled').length, 1);
    const rejectedSub = submissions.find((r) => r.status === 'rejected');
    assert.ok(
      rejectedSub?.status === 'rejected' &&
        rejectedSub.reason instanceof DuplicateUsernameError,
    );

    const slug = (await store.listApps({}))[0].slug;
    const review = {
      appSlug: slug,
      tgUserId: 4242,
      authorName: 'Tester',
      rating: 5,
      text: 'Great app.',
      status: 'approved' as const,
    };
    const reviews = await Promise.allSettled([
      store.createReview(review),
      store.createReview(review),
    ]);
    assert.equal(reviews.filter((r) => r.status === 'fulfilled').length, 1);
    const rejectedReview = reviews.find((r) => r.status === 'rejected');
    assert.ok(
      rejectedReview?.status === 'rejected' &&
        rejectedReview.reason instanceof DuplicateReviewError,
    );
    assert.equal((await store.listAppReviews(slug)).count, 1);
  });
});

test('security-context cache: warm list is 2 queries, report write invalidates', async () => {
  await withStore(async (store) => {
    const apps = await store.listApps({});
    const rootDb = (store as unknown as { rootDb: Record<string, Function> }).rootDb;
    let queries = 0;
    const originals = new Map<string, Function>();
    for (const method of ['query', 'get', 'run', 'exec']) {
      originals.set(method, rootDb[method].bind(rootDb));
      rootDb[method] = async (...args: unknown[]) => {
        queries += 1;
        return originals.get(method)!(...args);
      };
    }
    try {
      queries = 0;
      await store.listApps({});
      // apps + review aggregate; security context served from cache.
      assert.equal(queries, 2);
      queries = 0;
      await store.getApp(apps[0].slug);
      assert.equal(queries, 2);
    } finally {
      for (const [method, fn] of originals) rootDb[method] = fn;
    }

    // A report write invalidates immediately: the next detail read
    // reflects the open report despite the 60s cache TTL.
    const before = await store.getApp(apps[0].slug);
    await store.createScamReportSubmission({
      username: apps[0].username,
      category: 'scam',
      description: 'Suspicious behavior reported by a user.',
      evidenceUrl: '',
      reporterContact: '',
    });
    const after = await store.getApp(apps[0].slug);
    assert.equal(after?.openReportCount, (before?.openReportCount ?? 0) + 1);

    // View recording updates cached totals in place.
    const viewBefore = after?.viewCount ?? 0;
    await store.recordAppView({
      appId: apps[0].id,
      visitorHash: 'audit-test-visitor',
      userId: null,
    });
    const viewed = await store.getApp(apps[0].slug);
    assert.equal(viewed?.viewCount, viewBefore + 1);
  });
});

test('hybrid search: one catalog fetch, lexical fallback is not cached', async () => {
  await withStore(async (store) => {
    let searchCalls = 0;
    const semantic: SemanticSearch = {
      enabled: true,
      model: 'test',
      async search() {
        searchCalls += 1;
        // First attempt degrades (Voyage cooldown), then recovers.
        return searchCalls === 1 ? null : [{ slug: 'kalameh', score: 0.9 }];
      },
      async sync() {
        throw new Error('not used');
      },
      async close() {},
    };
    let catalogFetches = 0;
    const original = store.listAppsForSearch.bind(store);
    store.listAppsForSearch = async (options) => {
      catalogFetches += 1;
      return original(options);
    };
    const server = await startServer(store, { semanticSearch: semantic });
    try {
      const url = `${server.baseUrl}/api/apps?search=${encodeURIComponent('کلمه')}`;
      const first = await (await fetch(url)).json();
      assert.equal(first.search.mode, 'lexical');
      // Same query again: recovery is visible immediately because
      // the lexical fallback body was not cached.
      const second = await (await fetch(url)).json();
      assert.equal(second.search.mode, 'hybrid');
      assert.equal(searchCalls, 2);
      // Exactly one catalog fetch per request (no double listApps).
      assert.equal(catalogFetches, 2);
    } finally {
      await server.close();
    }
  });
});

test('semantic service: cached hits survive cooldown, identical queries dedupe', async () => {
  let embedCalls = 0;
  let failWith429 = false;
  const embedder: EmbeddingProvider = {
    async embed(texts) {
      embedCalls += 1;
      if (failWith429) {
        throw Object.assign(new Error('rate limited'), { code: 429 });
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
      return texts.map(() => [1, 0, 0]);
    },
  };
  const vectors: VectorStore = {
    async search() {
      return [{ slug: 'kalameh', score: 0.9 }];
    },
    async existingHashes() {
      return new Map();
    },
    async upsert() {},
    async deleteStale() {
      return 0;
    },
    async ensureIndex() {
      return 'ready';
    },
    async close() {},
  };
  const service = new SemanticSearchService(embedder, vectors, 'voyage-4-lite', 3, 0.35);

  // Concurrent identical queries share one Voyage call.
  const [a, b] = await Promise.all([service.search('word game'), service.search('word game')]);
  assert.deepEqual(a, [{ slug: 'kalameh', score: 0.9 }]);
  assert.deepEqual(b, a);
  assert.equal(embedCalls, 1);

  // A 429 on a new query starts the cooldown...
  failWith429 = true;
  assert.equal(await service.search('another query'), null);
  // ...but the cached query still answers hybrid.
  assert.deepEqual(await service.search('word game'), [{ slug: 'kalameh', score: 0.9 }]);
});
