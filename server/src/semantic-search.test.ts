import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import {
  SemanticSearchService,
  VoyageEmbedder,
  cosineSimilarity,
  sanitizeSemanticError,
  appEmbeddingText,
  embeddingContentHash,
  voyageBaseUrl,
  type EmbeddingProvider,
  type SemanticSearch,
  type VectorDocument,
  type VectorStore,
} from './semantic-search.js';
import { createStore } from './store.js';
import type { AppRow } from './types.js';

function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), analyticsSalt: 'semantic-test-salt', ...overrides };
}

class FakeEmbedder implements EmbeddingProvider {
  calls: Array<{ texts: string[]; inputType: string }> = [];
  async embed(texts: string[], inputType: 'query' | 'document'): Promise<number[][]> {
    this.calls.push({ texts, inputType });
    return texts.map(() => [1, 0, 0]);
  }
}

class FakeVectors implements VectorStore {
  docs = new Map<string, VectorDocument>();
  deleted: string[] = [];
  async search() {
    return [
      { slug: 'kalameh', score: 0.9 },
      { slug: 'below-threshold', score: 0.1 },
    ];
  }
  async existingHashes() {
    return new Map([...this.docs.values()].map((doc) => [doc.slug, doc.contentHash]));
  }
  async upsert(documents: VectorDocument[]) {
    for (const doc of documents) this.docs.set(doc.slug, doc);
  }
  async deleteStale(_model: string, keepSlugs: string[]) {
    const keep = new Set(keepSlugs);
    let count = 0;
    for (const slug of [...this.docs.keys()]) {
      if (!keep.has(slug)) {
        this.docs.delete(slug);
        this.deleted.push(slug);
        count += 1;
      }
    }
    return count;
  }
  async ensureIndex() {
    return 'ready';
  }
  async close() {}
}

test('voyage endpoint routing: Atlas keys vs direct keys vs override', () => {
  assert.equal(voyageBaseUrl('al-test'), 'https://ai.mongodb.com/v1');
  assert.equal(voyageBaseUrl('pa-test'), 'https://api.voyageai.com/v1');
  assert.equal(voyageBaseUrl('al-test', 'https://eu.ai.mongodb.com/v1/'), 'https://eu.ai.mongodb.com/v1');
});

test('VoyageEmbedder sends model/input_type/dimensions and validates vectors', async () => {
  let seenUrl = '';
  let seenBody: Record<string, unknown> = {};
  const embedder = new VoyageEmbedder('al-test', 'voyage-4-lite', 3, 'https://ai.mongodb.com/v1', async (url, init) => {
    seenUrl = String(url);
    seenBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(
      JSON.stringify({ data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });
  assert.deepEqual(await embedder.embed(['مدیریت گروه'], 'query'), [[0.1, 0.2, 0.3]]);
  assert.equal(seenUrl, 'https://ai.mongodb.com/v1/embeddings');
  assert.equal(seenBody.model, 'voyage-4-lite');
  assert.equal(seenBody.input_type, 'query');
  assert.equal(seenBody.output_dimension, 3);
});

test('sync embeds changed apps once, skips unchanged, prunes stale', async () => {
  const store = await createStore(':memory:');
  try {
    const apps = (await store.listApps({})).slice(0, 3);
    const embedder = new FakeEmbedder();
    const vectors = new FakeVectors();
    vectors.docs.set('stale-app', {
      slug: 'stale-app',
      embedding: [0, 0, 0],
      contentHash: 'old',
      model: 'voyage-4-lite',
      dimensions: 3,
      category: 'tools',
      origin: 'global',
      languages: ['fa'],
      updatedAt: new Date(),
    });
    const service = new SemanticSearchService(embedder, vectors, 'voyage-4-lite', 3, 0.35);
    const first = await service.sync(apps);
    assert.equal(first.embedded, 3);
    assert.equal(first.deleted, 1);
    assert.equal(embedder.calls[0].inputType, 'document');
    // Trilingual text is what gets embedded.
    assert.ok(appEmbeddingText(apps[0]).includes(apps[0].nameFa));
    assert.equal(
      vectors.docs.get(apps[0].slug)?.contentHash,
      embeddingContentHash(appEmbeddingText(apps[0]), 'voyage-4-lite', 3),
    );
    const second = await service.sync(apps);
    assert.equal(second.embedded, 0);
    assert.equal(second.unchanged, 3);
  } finally {
    await store.close();
  }
});

test('search filters by score and falls back to null on provider failure', async () => {
  const vectors = new FakeVectors();
  const ok = new SemanticSearchService(new FakeEmbedder(), vectors, 'voyage-4-lite', 3, 0.35);
  assert.deepEqual(await ok.search('word game'), [{ slug: 'kalameh', score: 0.9 }]);

  const failing: EmbeddingProvider = {
    async embed() {
      throw new Error('provider down');
    },
  };
  const degraded = new SemanticSearchService(failing, vectors, 'voyage-4-lite', 3, 0.35);
  assert.equal(await degraded.search('word game'), null);

  const disabled = new SemanticSearchService(null, null, 'voyage-4-lite', 3, 0.35);
  assert.equal(disabled.enabled, false);
  assert.equal(await disabled.search('word game'), null);
});

async function startServer(config: Config, semanticSearch?: SemanticSearch) {
  const store = await createStore(':memory:');
  const server = createApp(config, store, { semanticSearch }).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    store,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await store.close();
    },
  };
}

test('GET /api/apps?search= is hybrid when semantic is on, lexical when off/failing', async () => {
  const semantic: SemanticSearch = {
    enabled: true,
    model: 'voyage-4-lite',
    async search() {
      // Kalameh is a word game; a meaning-only query that lexical
      // search would miss still surfaces it via the vector hit.
      return [{ slug: 'kalameh', score: 0.88 }];
    },
    async sync(apps: AppRow[]) {
      return {
        total: apps.length,
        embedded: apps.length,
        unchanged: 0,
        deleted: 0,
        model: 'voyage-4-lite',
        dimensions: 1024,
        index: 'ready',
      };
    },
    async close() {},
  };
  const hybrid = await startServer(testConfig({ adminToken: 'test-admin' }), semantic);
  try {
    const response = await fetch(`${hybrid.baseUrl}/api/apps?search=${encodeURIComponent('بازی حدس کلمه روزانه')}`);
    assert.equal(response.status, 200);
    const json = (await response.json()) as {
      apps: Array<{ slug: string }>;
      search: { mode: string; semantic: boolean };
    };
    assert.equal(json.search.mode, 'hybrid');
    assert.ok(json.apps.some((app) => app.slug === 'kalameh'));

    // Admin sync requires the token.
    const denied = await fetch(`${hybrid.baseUrl}/api/admin/semantic-search/sync`, { method: 'POST' });
    assert.equal(denied.status, 401);
    const allowed = await fetch(`${hybrid.baseUrl}/api/admin/semantic-search/sync`, {
      method: 'POST',
      headers: { 'x-admin-token': 'test-admin' },
    });
    assert.equal(allowed.status, 200);
    const syncJson = (await allowed.json()) as { ok: boolean; total: number };
    assert.equal(syncJson.ok, true);
    assert.ok(syncJson.total > 0);
  } finally {
    await hybrid.close();
  }

  // No env config => disabled => exact lexical behavior + mode flag.
  const lexical = await startServer(testConfig());
  try {
    const response = await fetch(`${lexical.baseUrl}/api/apps?search=kalameh`);
    const json = (await response.json()) as {
      apps: Array<{ slug: string }>;
      search: { mode: string };
    };
    assert.equal(json.search.mode, 'lexical');
    assert.ok(json.apps.some((app) => app.slug === 'kalameh'));
    const sync = await fetch(`${lexical.baseUrl}/api/admin/semantic-search/sync`, { method: 'POST' });
    assert.equal(sync.status, 503); // admin disabled without ADMIN_TOKEN
  } finally {
    await lexical.close();
  }
});


test('sanitizeSemanticError redacts URIs, keys and passwords but keeps code', () => {
  const error = Object.assign(new Error('bad auth mongodb+srv://user:s3cret@host/db key al-abcdefghijklmnop password=hunter2'), { code: 8000, name: 'MongoServerError' });
  const diagnostic = sanitizeSemanticError(error);
  assert.equal(diagnostic.name, 'MongoServerError');
  assert.equal(diagnostic.code, 8000);
  assert.ok(!diagnostic.message.includes('s3cret'));
  assert.ok(!diagnostic.message.includes('al-abcdefghijklmnop'));
  assert.ok(!diagnostic.message.includes('hunter2'));
  assert.ok(diagnostic.message.includes('[redacted'));
});

test('cosineSimilarity exact fallback scoring', () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([1], [1, 0]), 0);
});

test('sync still stores embeddings when vector index is unavailable (M0)', async () => {
  const store = await createStore(':memory:');
  try {
    const apps = (await store.listApps({})).slice(0, 2);
    const vectors = new FakeVectors();
    vectors.ensureIndex = async () => 'unavailable:AtlasError';
    const service = new SemanticSearchService(new FakeEmbedder(), vectors, 'voyage-4-lite', 3, 0.35);
    const result = await service.sync(apps);
    assert.equal(result.index, 'unavailable:AtlasError');
    assert.equal(result.embedded, 2);
    assert.equal(vectors.docs.size, 2);
  } finally { await store.close(); }
});

test('admin sync failure returns sanitized diagnostic only', async () => {
  const semantic: SemanticSearch = {
    enabled: true, model: 'voyage-4-lite',
    async search() { return null; },
    async sync() { throw Object.assign(new Error('voyage_embeddings_http_401: invalid key al-abcdefghijklmnop mongodb+srv://u:p@h/db'), { code: 401 }); },
    async close() {},
  };
  const server = await startServer(testConfig({ adminToken: 'test-admin' }), semantic);
  try {
    const response = await fetch(`${server.baseUrl}/api/admin/semantic-search/sync`, { method: 'POST', headers: { 'x-admin-token': 'test-admin' } });
    assert.equal(response.status, 502);
    const json = await response.json() as { error: string; diagnostic: { code: number; message: string } };
    assert.equal(json.error, 'semantic_search_sync_failed');
    assert.equal(json.diagnostic.code, 401);
    assert.ok(!JSON.stringify(json).includes('al-abcdefghijklmnop'));
    assert.ok(!JSON.stringify(json).includes('u:p@h'));
  } finally { await server.close(); }
});
