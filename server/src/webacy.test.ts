import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assessScamCheck,
  HeuristicProvider,
  parseCheckInput,
  type AssessContext,
} from './check-v2.js';
import { WebacyClient, WebacyProvider, webacyLevelForScore, type WebacyFetchFn } from './webacy.js';

const EVM_ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const SOLANA_ADDRESS = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

interface RecordedCall {
  url: string;
  init: RequestInit;
}

/** Mock fetch that routes by URL substring and records every call. */
function mockFetch(
  routes: Array<{ match: string; respond: () => Response | Promise<Response> }>,
): { fetchFn: WebacyFetchFn; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchFn: WebacyFetchFn = async (url, init) => {
    calls.push({ url, init });
    const route = routes.find((r) => url.includes(r.match));
    if (!route) return jsonResponse(404, { message: 'not found' });
    return route.respond();
  };
  return { fetchFn, calls };
}

function makeCtx(raw: string, extra: Partial<AssessContext> = {}): AssessContext {
  return {
    parsed: parseCheckInput(raw),
    catalog: [],
    catalogMatch: null,
    reportCount: 0,
    legacyScore: null,
    legacyFactors: [],
    legacyImpersonation: null,
    lookalike: null,
    exactBrand: false,
    walletBlocklisted: false,
    urlResolution: null,
    now: Date.parse('2026-12-11T00:00:00Z'),
    ...extra,
  };
}

test('webacyLevelForScore follows the documented bands', () => {
  assert.equal(webacyLevelForScore(0), 'low');
  assert.equal(webacyLevelForScore(23), 'low');
  assert.equal(webacyLevelForScore(23.5), 'medium');
  assert.equal(webacyLevelForScore(50), 'medium');
  assert.equal(webacyLevelForScore(50.5), 'high');
  assert.equal(webacyLevelForScore(100), 'high');
});

test('client without an API key never calls fetch and returns null', async () => {
  const { fetchFn, calls } = mockFetch([]);
  const client = new WebacyClient({ fetchFn });
  assert.equal(client.enabled, false);
  assert.equal(await client.addressRisk(EVM_ADDRESS, 'eth'), null);
  assert.equal(await client.contractRisk(EVM_ADDRESS), null);
  assert.equal(await client.urlRisk('https://example.com'), null);
  assert.equal(calls.length, 0);
});

test('addressRisk parses the documented shape and sends x-api-key + chain', async () => {
  const { fetchFn, calls } = mockFetch([
    {
      match: '/addresses/',
      respond: () =>
        jsonResponse(200, {
          count: 3,
          medium: 1,
          high: 2,
          overallRisk: 82.4,
          addressType: 'CONTRACT',
          issues: [{ score: 40, tags: ['drainer', 'is_honeypot'] }, { score: 10, tags: ['drainer'] }],
        }),
    },
  ]);
  const client = new WebacyClient({ apiKey: 'test-key', fetchFn });
  const risk = await client.addressRisk(EVM_ADDRESS, 'eth');
  assert.deepEqual(risk, {
    score: 82.4,
    level: 'high',
    count: 3,
    medium: 1,
    high: 2,
    isContract: true,
    tags: ['drainer', 'is_honeypot'],
  });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith('https://api.webacy.com/addresses/'));
  assert.ok(calls[0].url.includes('chain=eth'));
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers['x-api-key'], 'test-key');
});

test('contractRisk and urlRisk parse their documented shapes', async () => {
  const { fetchFn, calls } = mockFetch([
    {
      match: '/contracts/',
      respond: () => jsonResponse(200, { score: 61, tags: ['mintable', 'is_proxy'], categories: [] }),
    },
    {
      match: '/url',
      respond: () =>
        jsonResponse(200, { riskLevel: 'high', description: 'Known phishing site.', message: 'report' }),
    },
  ]);
  const client = new WebacyClient({ apiKey: 'test-key', fetchFn });
  assert.deepEqual(await client.contractRisk(EVM_ADDRESS), {
    score: 61,
    level: 'high',
    tags: ['mintable', 'is_proxy'],
  });
  assert.deepEqual(await client.urlRisk('https://uniswap-claim.example'), {
    riskLevel: 'high',
    description: 'Known phishing site.',
  });
  const urlCall = calls.find((c) => c.url.endsWith('/url'));
  assert.equal(urlCall?.init.method, 'POST');
  assert.deepEqual(JSON.parse(String(urlCall?.init.body)), { url: 'https://uniswap-claim.example' });
});

test('client returns null on HTTP errors, bad JSON and network failures', async () => {
  const cases: WebacyFetchFn[] = [
    async () => jsonResponse(500, { message: 'boom' }),
    async () => jsonResponse(401, { message: 'Unauthorized' }),
    async () => new Response('not json', { status: 200 }),
    async () => jsonResponse(200, { unexpected: true }),
    async () => {
      throw new Error('socket hang up');
    },
    async () => {
      throw new DOMException('timed out', 'TimeoutError');
    },
  ];
  for (const fetchFn of cases) {
    const client = new WebacyClient({ apiKey: 'test-key', fetchFn });
    assert.equal(await client.addressRisk(EVM_ADDRESS, 'eth'), null);
    assert.equal(await client.urlRisk('https://example.com'), null);
  }
});

test('client caches responses within the TTL', async () => {
  const { fetchFn, calls } = mockFetch([
    { match: '/addresses/', respond: () => jsonResponse(200, { overallRisk: 5, count: 0, medium: 0, high: 0, issues: [] }) },
  ]);
  let now = 1_000_000;
  const client = new WebacyClient({ apiKey: 'test-key', fetchFn, cacheTtlMs: 60_000, now: () => now });
  await client.addressRisk(EVM_ADDRESS, 'eth');
  await client.addressRisk(EVM_ADDRESS, 'eth');
  assert.equal(calls.length, 1);
  now += 61_000;
  await client.addressRisk(EVM_ADDRESS, 'eth');
  assert.equal(calls.length, 2);
});

test('a 429 quota response starts a cooldown until resetAt', async () => {
  const resetAt = new Date(2_000_000).toISOString();
  const { fetchFn, calls } = mockFetch([
    {
      match: '/addresses/',
      respond: () => jsonResponse(429, { message: 'quota', details: { limitType: 'quota', resetAt } }),
    },
  ]);
  let now = 1_000_000;
  const client = new WebacyClient({ apiKey: 'test-key', fetchFn, now: () => now });
  assert.equal(await client.addressRisk(EVM_ADDRESS, 'eth'), null);
  assert.equal(calls.length, 1);
  // During cooldown: no further network calls, still null (unknown, not safe).
  assert.equal(await client.addressRisk(EVM_ADDRESS, 'eth'), null);
  assert.equal(await client.urlRisk('https://example.com'), null);
  assert.equal(calls.length, 1);
  now = 2_000_001;
  await client.addressRisk(EVM_ADDRESS, 'eth');
  assert.equal(calls.length, 2);
});

test('provider: high-risk EVM address yields a danger factor with hardDanger', async () => {
  const { fetchFn } = mockFetch([
    {
      match: '/addresses/',
      respond: () =>
        jsonResponse(200, { overallRisk: 80, count: 2, medium: 0, high: 1, issues: [{ tags: ['drainer'] }] }),
    },
  ]);
  const provider = new WebacyProvider(new WebacyClient({ apiKey: 'k', fetchFn }));
  const factors = await provider.assess(makeCtx(EVM_ADDRESS));
  assert.equal(factors.length, 1);
  assert.equal(factors[0].id, 'webacy_address_high_risk');
  assert.equal(factors[0].severity, 'danger');
  assert.equal(factors[0].points, 40);
  assert.equal(factors[0].hardDanger, true);
  assert.equal(factors[0].data?.score, 80);
  assert.match(factors[0].detail, /Webacy/);
});

test('provider: EVM contract also pulls contract risk', async () => {
  const { fetchFn, calls } = mockFetch([
    {
      match: '/addresses/',
      respond: () => jsonResponse(200, { overallRisk: 30, count: 1, medium: 1, high: 0, isContract: true, issues: [] }),
    },
    { match: '/contracts/', respond: () => jsonResponse(200, { score: 70, tags: ['is_honeypot'] }) },
  ]);
  const provider = new WebacyProvider(new WebacyClient({ apiKey: 'k', fetchFn }));
  const factors = await provider.assess(makeCtx(EVM_ADDRESS));
  assert.deepEqual(
    factors.map((f) => f.id),
    ['webacy_address_medium_risk', 'webacy_contract_high_risk'],
  );
  assert.equal(factors[1].points, 21);
  assert.equal(calls.length, 2);
});

test('provider: low-risk Solana address is positive evidence', async () => {
  const { fetchFn, calls } = mockFetch([
    { match: '/addresses/', respond: () => jsonResponse(200, { overallRisk: 4, count: 0, medium: 0, high: 0, issues: [] }) },
  ]);
  const provider = new WebacyProvider(new WebacyClient({ apiKey: 'k', fetchFn }));
  const factors = await provider.assess(makeCtx(SOLANA_ADDRESS));
  assert.equal(factors.length, 1);
  assert.equal(factors[0].id, 'webacy_address_low_risk');
  assert.equal(factors[0].points, 0); // positive signal: shown, never subtracts
  assert.equal(factors[0].positiveEvidence, true);
  assert.ok(calls[0].url.includes('chain=sol'));
});

test('provider: URL verdicts map to phishing/lookalike/known/no-verdict factors', async () => {
  const cases = [
    ['high', 'webacy_url_phishing', 45, true],
    ['medium', 'webacy_url_lookalike', 25, undefined],
    ['low', 'webacy_url_known_site', 0, undefined],
    ['unknown', 'webacy_url_no_verdict', 0, undefined],
  ] as const;
  for (const [riskLevel, id, points, hardDanger] of cases) {
    const { fetchFn } = mockFetch([
      { match: '/url', respond: () => jsonResponse(200, { riskLevel, description: 'd' }) },
    ]);
    const provider = new WebacyProvider(new WebacyClient({ apiKey: 'k', fetchFn }));
    const factors = await provider.assess(makeCtx('https://suspicious-claim.example/free'));
    assert.equal(factors.length, 1, riskLevel);
    assert.equal(factors[0].id, id, riskLevel);
    assert.equal(factors[0].points, points, riskLevel);
    assert.equal(factors[0].hardDanger, hardDanger, riskLevel);
  }
});

test('provider: skips official hosts, TON, invalid wallets and blocklisted wallets', async () => {
  const { fetchFn, calls } = mockFetch([
    { match: '/url', respond: () => jsonResponse(200, { riskLevel: 'low', description: '' }) },
    { match: '/addresses/', respond: () => jsonResponse(200, { overallRisk: 90, count: 1, medium: 0, high: 1, issues: [] }) },
  ]);
  const provider = new WebacyProvider(new WebacyClient({ apiKey: 'k', fetchFn }));
  assert.deepEqual(await provider.assess(makeCtx('https://t.me/somechannel')), []);
  assert.deepEqual(await provider.assess(makeCtx('https://minibazaar.app/about')), []);
  assert.deepEqual(await provider.assess(makeCtx('0x1234')), []);
  assert.deepEqual(await provider.assess(makeCtx(EVM_ADDRESS, { walletBlocklisted: true })), []);
  assert.deepEqual(await provider.assess(makeCtx('grouptoolkitbot')), []);
  assert.equal(calls.length, 0);
});

test('provider: any Webacy failure contributes no factors', async () => {
  const failing: WebacyFetchFn = async () => jsonResponse(503, { message: 'down' });
  const provider = new WebacyProvider(new WebacyClient({ apiKey: 'k', fetchFn: failing }));
  assert.deepEqual(await provider.assess(makeCtx(EVM_ADDRESS)), []);
  assert.deepEqual(await provider.assess(makeCtx('https://suspicious.example')), []);
});

test('engine merge: Webacy factors move the score; absence keeps the zero baseline', async () => {
  const deps = { catalog: [], resolveUrl: async (url: string) => ({ ok: true, finalUrl: url, chain: [url], status: 200 }) };

  const baseline = await assessScamCheck(EVM_ADDRESS, { ...deps, providers: [new HeuristicProvider()] });
  // No history is not evidence of risk: indicator-only score is 0.
  assert.equal(baseline.score, 0);
  assert.equal(baseline.verdict, 'no-known-reports');

  const { fetchFn } = mockFetch([
    {
      match: '/addresses/',
      respond: () => jsonResponse(200, { overallRisk: 80, count: 2, medium: 0, high: 1, issues: [{ tags: ['drainer'] }] }),
    },
  ]);
  const enriched = await assessScamCheck(EVM_ADDRESS, {
    ...deps,
    providers: [new HeuristicProvider(), new WebacyProvider(new WebacyClient({ apiKey: 'k', fetchFn }))],
  });
  assert.equal(enriched.score, 40); // Webacy high-risk points only
  assert.equal(enriched.verdict, 'risk-indicators');
  assert.ok(enriched.factors.some((f) => f.id === 'webacy_address_high_risk'));

  // Provider registered but keyless client: identical to baseline.
  const keyless = await assessScamCheck(EVM_ADDRESS, {
    ...deps,
    providers: [new HeuristicProvider(), new WebacyProvider(new WebacyClient({ fetchFn }))],
  });
  assert.equal(keyless.score, baseline.score);
  assert.deepEqual(
    keyless.factors.map((f) => f.id),
    baseline.factors.map((f) => f.id),
  );
});

test('engine merge: Webacy low risk is a positive signal, verdict stays no-known-reports', async () => {
  const { fetchFn } = mockFetch([
    { match: '/addresses/', respond: () => jsonResponse(200, { overallRisk: 3, count: 0, medium: 0, high: 0, issues: [] }) },
  ]);
  const result = await assessScamCheck(SOLANA_ADDRESS, {
    catalog: [],
    providers: [new HeuristicProvider(), new WebacyProvider(new WebacyClient({ apiKey: 'k', fetchFn }))],
  });
  assert.equal(result.score, 0); // low-risk factor is 0 points, never negative
  assert.equal(result.verdict, 'no-known-reports');
  assert.ok(result.factors.some((f) => f.id === 'webacy_address_low_risk'));
});
