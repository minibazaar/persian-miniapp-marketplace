import { createHash } from 'node:crypto';
import { MongoClient, type Collection, type Document } from 'mongodb';
import type { Config } from './config.js';
import type { AppRow } from './types.js';

/**
 * Optional semantic search sidecar.
 *
 * The primary catalog remains SQLite/PostgreSQL. When both
 * VOYAGE_API_KEY and MONGODB_URI are configured, app listing text is
 * embedded with Voyage and stored in MongoDB Atlas (database
 * `minibazaar`, collection `app_embeddings`) for $vectorSearch.
 * Every failure path returns null/throws only to the admin sync
 * caller; public search falls back to the existing lexical search.
 */

export interface SemanticHit {
  slug: string;
  score: number;
}

export interface SemanticDiagnostic {
  name: string;
  code?: string | number;
  message: string;
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/mongodb(?:\+srv)?:\/\/[^\s"']+/gi, '[redacted-mongodb-uri]'],
  [/\b(?:al|pa)-[A-Za-z0-9_-]{8,}\b/g, '[redacted-api-key]'],
  [/(authorization\s*[:=]\s*bearer\s+)[^\s"']+/gi, '$1[redacted]'],
  [/((?:api[_-]?key|password|passwd|secret|token)\s*[:=]\s*)[^\s,"'}]+/gi, '$1[redacted]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s\/@:]+:)[^\s\/@]+@/gi, '$1[redacted]@'],
];

export function sanitizeSemanticError(error: unknown): SemanticDiagnostic {
  const record = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const rawName = error instanceof Error ? error.name : typeof record.name === 'string' ? record.name : 'Error';
  const name = /^[A-Za-z][A-Za-z0-9_.-]{0,80}$/.test(rawName) ? rawName : 'Error';
  const rawCode = record.code ?? record.codeName ?? record.status;
  const code = typeof rawCode === 'number' || (typeof rawCode === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(rawCode)) ? rawCode : undefined;
  let message = error instanceof Error ? error.message : typeof record.message === 'string' ? record.message : String(error ?? 'unknown error');
  for (const [pattern, replacement] of SECRET_PATTERNS) message = message.replace(pattern, replacement);
  message = message.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 500) || 'unknown error';
  return code === undefined ? { name, message } : { name, code, message };
}

export interface SemanticSyncResult {
  total: number;
  embedded: number;
  unchanged: number;
  deleted: number;
  model: string;
  dimensions: number;
  index: string;
}

export interface EmbeddingProvider {
  embed(texts: string[], inputType: 'query' | 'document'): Promise<number[][]>;
}

export interface VectorDocument {
  slug: string;
  embedding: number[];
  contentHash: string;
  model: string;
  dimensions: number;
  category: string;
  origin: string;
  languages: string[];
  updatedAt: Date;
}

export interface VectorStore {
  search(
    vector: number[],
    options: { model: string; limit: number },
  ): Promise<SemanticHit[]>;
  existingHashes(model: string): Promise<Map<string, string>>;
  upsert(documents: VectorDocument[]): Promise<void>;
  deleteStale(model: string, keepSlugs: string[]): Promise<number>;
  ensureIndex(dimensions: number): Promise<string>;
  close(): Promise<void>;
}

export interface SemanticSyncProgress {
  phase: 'preparing' | 'embedding' | 'indexing' | 'pruning' | 'done';
  total: number;
  changed: number;
  embedded: number;
  batchesCompleted: number;
  batchesTotal: number;
}

export interface SemanticSearch {
  readonly enabled: boolean;
  readonly model: string;
  search(query: string, limit?: number): Promise<SemanticHit[] | null>;
  sync(
    apps: AppRow[],
    onProgress?: (progress: SemanticSyncProgress) => void,
  ): Promise<SemanticSyncResult>;
  close(): Promise<void>;
}

export interface SemanticSearchOptions {
  /** Max listings per Voyage document request (default 12). */
  syncBatchSize?: number;
  /** Approx. token guard: max embedding-text chars per request. */
  syncMaxBatchChars?: number;
  /** Minimum delay between document requests (default 21s = <3 RPM). */
  syncDelayMs?: number;
  syncMaxRetries?: number;
  syncRetryBaseDelayMs?: number;
  /** After a query 429, serve lexical only for this long. */
  queryCooldownMs?: number;
  queryCacheTtlMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

export function parseRetryAfterMs(value: string | null, nowMs = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const dateMs = Date.parse(value);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - nowMs) : undefined;
}

function errorCode(error: unknown): string | number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const record = error as Record<string, unknown>;
  return typeof record.code === 'number' || typeof record.code === 'string' ? record.code : undefined;
}

function errorRetryAfterMs(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const value = (error as Record<string, unknown>).retryAfterMs;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

type FetchFn = typeof fetch;

export function voyageBaseUrl(apiKey: string, configured = ''): string {
  const explicit = configured.trim().replace(/\/+$/, '');
  if (explicit) return explicit;
  // Atlas-issued Voyage keys (al-…) use MongoDB's endpoint and the
  // Atlas free-token balance; direct Voyage keys (pa-…) use Voyage.
  return apiKey.startsWith('al-')
    ? 'https://ai.mongodb.com/v1'
    : 'https://api.voyageai.com/v1';
}

export class VoyageEmbedder implements EmbeddingProvider {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly dimensions: number,
    private readonly baseUrl: string,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  async embed(texts: string[], inputType: 'query' | 'document'): Promise<number[][]> {
    if (texts.length === 0) return [];
    const response = await this.fetchFn(`${this.baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        input: texts,
        model: this.model,
        input_type: inputType,
        output_dimension: this.dimensions,
        truncation: true,
      }),
      signal: AbortSignal.timeout(inputType === 'query' ? 8_000 : 30_000),
    });
    if (!response.ok) {
      // Include only a short sanitized provider detail for the
      // admin diagnostic; sanitizeSemanticError redacts any key/URI
      // a provider might echo before it reaches logs or clients.
      let detail = '';
      try {
        const body = await response.text();
        try {
          const parsed = JSON.parse(body) as Record<string, unknown>;
          const nested = parsed.error && typeof parsed.error === 'object' ? parsed.error as Record<string, unknown> : parsed;
          detail = [nested.code, nested.type, nested.message, parsed.detail]
            .filter((value): value is string => typeof value === 'string')
            .join(' ');
        } catch { detail = body; }
      } catch { /* status alone is enough */ }
      const error = new Error(`voyage_embeddings_http_${response.status}${detail ? `: ${detail}` : ''}`);
      Object.assign(error, {
        code: response.status,
        retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
      });
      throw error;
    }
    const payload = (await response.json()) as {
      data?: Array<{ embedding?: unknown; index?: unknown }>;
    };
    if (!Array.isArray(payload.data) || payload.data.length !== texts.length) {
      throw new Error('voyage_embeddings_invalid_response');
    }
    const ordered = [...payload.data].sort(
      (a, b) => Number(a.index ?? 0) - Number(b.index ?? 0),
    );
    return ordered.map((item) => {
      if (
        !Array.isArray(item.embedding) ||
        item.embedding.length !== this.dimensions ||
        !item.embedding.every((value) => typeof value === 'number' && Number.isFinite(value))
      ) {
        throw new Error('voyage_embeddings_invalid_vector');
      }
      return item.embedding as number[];
    });
  }
}

const VECTOR_INDEX = 'app_embeddings_vector';

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) return 0;
    dot += a[i] * b[i]; normA += a[i] * a[i]; normB += b[i] * b[i];
  }
  return normA && normB ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : 0;
}

export class MongoVectorStore implements VectorStore {
  private client: MongoClient | null = null;
  private collectionPromise: Promise<Collection<Document>> | null = null;
  private fallbackCache: { model: string; expiresAt: number; docs: Array<{ slug: string; embedding: number[] }> } | null = null;

  constructor(
    private readonly uri: string,
    private readonly database = 'minibazaar',
    private readonly collectionName = 'app_embeddings',
  ) {}

  private async collection(): Promise<Collection<Document>> {
    if (!this.collectionPromise) {
      this.collectionPromise = (async () => {
        this.client = new MongoClient(this.uri, {
          serverSelectionTimeoutMS: 5_000,
          connectTimeoutMS: 5_000,
          maxPoolSize: 5,
        });
        await this.client.connect();
        return this.client.db(this.database).collection(this.collectionName);
      })().catch((error: unknown) => {
        this.collectionPromise = null;
        throw error;
      });
    }
    return this.collectionPromise;
  }

  async ensureIndex(dimensions: number): Promise<string> {
    try {
      const collection = await this.collection();
      const indexes = await collection.listSearchIndexes().toArray();
      const existing = indexes.find((index) => index.name === VECTOR_INDEX) as
        | { name: string; queryable?: boolean }
        | undefined;
      if (existing) return existing.queryable ? 'ready' : 'building';
      await collection.createSearchIndex({
        name: VECTOR_INDEX,
        type: 'vectorSearch',
        definition: {
          fields: [
            { type: 'vector', path: 'embedding', numDimensions: dimensions, similarity: 'cosine' },
            { type: 'filter', path: 'model' },
            { type: 'filter', path: 'category' },
            { type: 'filter', path: 'origin' },
            { type: 'filter', path: 'languages' },
          ],
        },
      });
      return 'building';
    } catch (error) {
      // M0/shared tiers and a readWrite-only DB user may not be able
      // to list/create Atlas Search indexes. Embeddings are still
      // stored and searched exactly in-process (see search()).
      const diagnostic = sanitizeSemanticError(error);
      console.error('[minibazaar] semantic vector index unavailable; using exact cosine fallback:', JSON.stringify(diagnostic));
      return `unavailable:${diagnostic.code ?? diagnostic.name}`;
    }
  }
  async search(
    vector: number[],
    options: { model: string; limit: number },
  ): Promise<SemanticHit[]> {
    const collection = await this.collection();
    try {
      const rows = await collection.aggregate([
        { $vectorSearch: { index: VECTOR_INDEX, path: 'embedding', queryVector: vector, exact: true, limit: options.limit, filter: { model: { $eq: options.model } } } },
        { $project: { _id: 0, slug: 1, score: { $meta: 'vectorSearchScore' } } },
      ]).toArray();
      const hits = rows.flatMap((row) => typeof row.slug === 'string' && typeof row.score === 'number' ? [{ slug: row.slug, score: row.score }] : []);
      if (hits.length > 0) return hits;
      // Empty can mean the index is absent/building on M0; verify
      // with the exact fallback instead of silently returning none.
    } catch (error) {
      console.error('[minibazaar] $vectorSearch unavailable; using exact cosine fallback:', JSON.stringify(sanitizeSemanticError(error)));
    }
    return this.exactCosineSearch(collection, vector, options);
  }

  private async exactCosineSearch(
    collection: Collection<Document>,
    vector: number[],
    options: { model: string; limit: number },
  ): Promise<SemanticHit[]> {
    const now = Date.now();
    if (!this.fallbackCache || this.fallbackCache.model !== options.model || this.fallbackCache.expiresAt <= now) {
      const rows = await collection
        .find({ model: options.model }, { projection: { _id: 0, slug: 1, embedding: 1 } })
        .limit(5_000)
        .toArray();
      this.fallbackCache = {
        model: options.model,
        expiresAt: now + 60_000,
        docs: rows.flatMap((row) => typeof row.slug === 'string' && Array.isArray(row.embedding) ? [{ slug: row.slug, embedding: row.embedding as number[] }] : []),
      };
    }
    return this.fallbackCache.docs
      .map((doc) => ({ slug: doc.slug, score: cosineSimilarity(vector, doc.embedding) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, options.limit);
  }
  async existingHashes(model: string): Promise<Map<string, string>> {
    const collection = await this.collection();
    const rows = await collection
      .find({ model }, { projection: { _id: 0, slug: 1, contentHash: 1 } })
      .toArray();
    return new Map(
      rows.flatMap((row) =>
        typeof row.slug === 'string' && typeof row.contentHash === 'string'
          ? [[row.slug, row.contentHash] as const]
          : [],
      ),
    );
  }

  async upsert(documents: VectorDocument[]): Promise<void> {
    if (documents.length === 0) return;
    const collection = await this.collection();
    await collection.bulkWrite(
      documents.map((document) => ({
        updateOne: {
          filter: { slug: document.slug, model: document.model },
          update: { $set: document },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    this.fallbackCache = null;
  }

  async deleteStale(model: string, keepSlugs: string[]): Promise<number> {
    const collection = await this.collection();
    const result = await collection.deleteMany({
      model,
      slug: { $nin: keepSlugs },
    });
    this.fallbackCache = null;
    return result.deletedCount;
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.collectionPromise = null;
    await client?.close();
  }
}

/** Trilingual document text; labels help cross-language retrieval. */
export function appEmbeddingText(app: AppRow): string {
  // Per-field caps keep every language represented while bounding
  // tokens: Voyage's no-payment tier allows only 10K TPM, so a few
  // 12K-char listings in one batch would 429 the whole sync.
  const cap = (value: string, max: number) => value.trim().slice(0, max);
  const parts = [
    cap(app.nameFa, 160),
    cap(app.nameEn, 160),
    cap(app.nameAr, 160),
    `@${app.username.replace(/^@/, '')}`,
    cap(app.category, 120),
    cap(app.developer, 120),
    cap(app.shortFa, 500),
    cap(app.shortEn, 500),
    cap(app.shortAr, 500),
    cap(app.descriptionFa, 700),
    cap(app.descriptionEn, 700),
    cap(app.descriptionAr, 700),
    ...app.featuresFa.slice(0, 8).map((feature) => cap(feature, 160)),
    ...app.featuresEn.slice(0, 8).map((feature) => cap(feature, 160)),
    ...app.featuresAr.slice(0, 8).map((feature) => cap(feature, 160)),
    cap(app.editorNoteFa, 300),
    cap(app.editorNoteEn, 300),
    cap(app.editorNoteAr, 300),
    cap(app.languages, 120),
  ];
  return [...new Set(parts.filter(Boolean))].join('\n').slice(0, 2_400);
}

export function embeddingContentHash(text: string, model: string, dimensions: number): string {
  return createHash('sha256')
    .update(`${model}\0${dimensions}\0${text}`)
    .digest('hex');
}

export class SemanticSearchService implements SemanticSearch {
  readonly enabled: boolean;
  private readonly syncBatchSize: number;
  private readonly syncMaxBatchChars: number;
  private readonly syncDelayMs: number;
  private readonly syncMaxRetries: number;
  private readonly syncRetryBaseDelayMs: number;
  private readonly queryCooldownMs: number;
  private readonly queryCacheTtlMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly random: () => number;
  private syncActive = false;
  private queryCooldownUntil = 0;
  private readonly queryCache = new Map<string, { expiresAt: number; hits: SemanticHit[] }>();
  private readonly queryInflight = new Map<string, Promise<SemanticHit[] | null>>();

  constructor(
    private readonly embedder: EmbeddingProvider | null,
    private readonly vectors: VectorStore | null,
    readonly model: string,
    private readonly dimensions: number,
    private readonly minScore: number,
    options: SemanticSearchOptions = {},
  ) {
    this.enabled = Boolean(embedder && vectors);
    const clamp = (value: number | undefined, fallback: number, min: number, max: number) =>
      value !== undefined && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
    this.syncBatchSize = Math.floor(clamp(options.syncBatchSize, 12, 1, 64));
    this.syncMaxBatchChars = Math.floor(clamp(options.syncMaxBatchChars, 7_000, 1_000, 100_000));
    this.syncDelayMs = clamp(options.syncDelayMs, 21_000, 0, 300_000);
    this.syncMaxRetries = Math.floor(clamp(options.syncMaxRetries, 5, 0, 10));
    this.syncRetryBaseDelayMs = clamp(options.syncRetryBaseDelayMs, 21_000, 0, 300_000);
    this.queryCooldownMs = clamp(options.queryCooldownMs, 60_000, 0, 3_600_000);
    this.queryCacheTtlMs = clamp(options.queryCacheTtlMs, 60_000, 0, 3_600_000);
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
  }

  async search(query: string, limit = 50): Promise<SemanticHit[] | null> {
    const clean = query.trim().slice(0, 300);
    if (!this.enabled || !clean) return null;
    const boundedLimit = Math.max(1, Math.min(limit, 100));
    const cacheKey = `${boundedLimit}\0${clean.toLocaleLowerCase()}`;
    // Cached hits cost no Voyage budget: serve them even during a
    // sync or a 429 cooldown instead of degrading to lexical.
    const cached = this.queryCache.get(cacheKey);
    if (cached && cached.expiresAt > this.now()) return [...cached.hits];
    // Reserve the tiny 3 RPM budget for an in-flight sync, and stop
    // hammering Voyage after a query 429; lexical search covers both.
    if (this.syncActive || this.queryCooldownUntil > this.now()) return null;
    // Dedupe concurrent identical queries into one Voyage call.
    const inflight = this.queryInflight.get(cacheKey);
    if (inflight) return inflight;
    const run = this.searchUncached(clean, boundedLimit, cacheKey).finally(() => {
      if (this.queryInflight.get(cacheKey) === run) {
        this.queryInflight.delete(cacheKey);
      }
    });
    this.queryInflight.set(cacheKey, run);
    return run;
  }

  private async searchUncached(
    clean: string,
    boundedLimit: number,
    cacheKey: string,
  ): Promise<SemanticHit[] | null> {
    try {
      const [vector] = await this.embedder!.embed([clean], 'query');
      const hits = await this.vectors!.search(vector, {
        model: this.model,
        limit: boundedLimit,
      });
      const filtered = hits.filter((hit) => hit.score >= this.minScore);
      if (this.queryCacheTtlMs > 0) {
        if (this.queryCache.size >= 256) this.queryCache.clear();
        this.queryCache.set(cacheKey, {
          expiresAt: this.now() + this.queryCacheTtlMs,
          hits: filtered,
        });
      }
      return filtered;
    } catch (error) {
      if (errorCode(error) === 429) {
        this.queryCooldownUntil =
          this.now() + Math.max(this.queryCooldownMs, errorRetryAfterMs(error) ?? 0);
      }
      // Public search must never fail because an optional provider
      // or Atlas is unavailable. Details stay out of client output.
      return null;
    }
  }

  private async embedDocumentsWithRetry(texts: string[]): Promise<number[][]> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.embedder!.embed(texts, 'document');
      } catch (error) {
        const code = errorCode(error);
        const retryable = code === 429 || code === 502 || code === 503 || code === 504;
        if (!retryable || attempt >= this.syncMaxRetries) throw error;
        const exponential = this.syncRetryBaseDelayMs * 2 ** attempt;
        const jitter = Math.floor(this.random() * 1_000);
        const delay = Math.min(
          300_000,
          Math.max(this.syncDelayMs, errorRetryAfterMs(error) ?? 0, exponential) + jitter,
        );
        console.error(
          '[minibazaar] semantic sync embedding retry:',
          JSON.stringify({ ...sanitizeSemanticError(error), attempt: attempt + 1, delayMs: delay }),
        );
        if (delay > 0) await this.sleep(delay);
      }
    }
  }

  async sync(
    apps: AppRow[],
    onProgress?: (progress: SemanticSyncProgress) => void,
  ): Promise<SemanticSyncResult> {
    if (!this.enabled) throw new Error('semantic_search_disabled');
    if (this.syncActive) {
      throw Object.assign(new Error('semantic_search_sync_already_running'), { code: 409 });
    }
    this.syncActive = true;
    try {
      const existing = await this.vectors!.existingHashes(this.model);
      const prepared = apps.map((app) => {
        const text = appEmbeddingText(app);
        return { app, text, hash: embeddingContentHash(text, this.model, this.dimensions) };
      });
      const changed = prepared.filter((item) => existing.get(item.app.slug) !== item.hash);

      // Adaptive batches: at most syncBatchSize listings AND at most
      // syncMaxBatchChars of text, so long listings shrink the batch
      // instead of blowing the 10K TPM no-payment limit.
      const batches: Array<typeof changed> = [];
      let batch: typeof changed = [];
      let batchChars = 0;
      for (const item of changed) {
        if (
          batch.length > 0 &&
          (batch.length >= this.syncBatchSize || batchChars + item.text.length > this.syncMaxBatchChars)
        ) {
          batches.push(batch);
          batch = [];
          batchChars = 0;
        }
        batch.push(item);
        batchChars += item.text.length;
      }
      if (batch.length > 0) batches.push(batch);

      let embedded = 0;
      const report = (phase: SemanticSyncProgress['phase'], batchesCompleted: number) =>
        onProgress?.({
          phase,
          total: apps.length,
          changed: changed.length,
          embedded,
          batchesCompleted,
          batchesTotal: batches.length,
        });
      report('embedding', 0);

      for (let index = 0; index < batches.length; index += 1) {
        // Pace document calls below 3 RPM (21s apart by default).
        // The first call goes immediately; retries pace themselves.
        if (index > 0 && this.syncDelayMs > 0) await this.sleep(this.syncDelayMs);
        const current = batches[index];
        const embeddings = await this.embedDocumentsWithRetry(current.map((item) => item.text));
        await this.vectors!.upsert(
          current.map((item, indexInBatch) => ({
            slug: item.app.slug,
            embedding: embeddings[indexInBatch],
            contentHash: item.hash,
            model: this.model,
            dimensions: this.dimensions,
            category: item.app.category,
            origin: item.app.origin,
            languages: item.app.languages
              .split(',')
              .map((language) => language.trim().toLowerCase())
              .filter(Boolean),
            updatedAt: new Date(),
          })),
        );
        embedded += current.length;
        report('embedding', index + 1);
      }

      report('indexing', batches.length);
      const index = await this.vectors!.ensureIndex(this.dimensions);
      report('pruning', batches.length);
      const deleted = await this.vectors!.deleteStale(
        this.model,
        prepared.map((item) => item.app.slug),
      );
      this.queryCache.clear();
      report('done', batches.length);
      return {
        total: apps.length,
        embedded: changed.length,
        unchanged: apps.length - changed.length,
        deleted,
        model: this.model,
        dimensions: this.dimensions,
        index,
      };
    } finally {
      this.syncActive = false;
    }
  }

  async close(): Promise<void> {
    await this.vectors?.close();
  }
}

export function createSemanticSearch(config: Config): SemanticSearchService {
  const enabled = Boolean(config.voyageApiKey && config.mongodbUri);
  return new SemanticSearchService(
    enabled
      ? new VoyageEmbedder(
          config.voyageApiKey,
          config.voyageModel,
          config.voyageDimensions,
          voyageBaseUrl(config.voyageApiKey, config.voyageApiBaseUrl),
        )
      : null,
    enabled
      ? new MongoVectorStore(
          config.mongodbUri,
          config.mongodbDatabase,
          config.mongodbCollection,
        )
      : null,
    config.voyageModel,
    config.voyageDimensions,
    config.semanticMinScore,
    {
      syncBatchSize: config.semanticSyncBatchSize,
      syncMaxBatchChars: config.semanticSyncMaxBatchChars,
      syncDelayMs: config.semanticSyncDelayMs,
      syncMaxRetries: config.semanticSyncMaxRetries,
      syncRetryBaseDelayMs: config.semanticSyncRetryBaseDelayMs,
      queryCooldownMs: config.semanticQueryCooldownMs,
    },
  );
}
