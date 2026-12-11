/**
 * Webacy (DD.xyz) risk-API integration for the scam-check engine.
 *
 * Env-gated and fail-open by design: the provider is registered only
 * when WEBACY_API_KEY is configured, and every failure mode (no key,
 * HTTP error, timeout, malformed body, quota cooldown) resolves to
 * "no Webacy factors", so scam-check behaves exactly as it did
 * before this module existed. Webacy data is treated as unknown —
 * never as safe — when a call does not complete.
 *
 * API facts (docs.webacy.com, verified 11 Dec 2026):
 * - Base URL https://api.webacy.com (no /api prefix); auth via the
 *   `x-api-key` header.
 * - Address/wallet risk: GET /addresses/{address}?chain=eth|sol|…
 *   → { overallRisk (0–100), count, medium, high, issues[], … }.
 *   Bands: 0–23 low, 23.1–50 medium, 50.1–100 high.
 * - Contract risk (EVM only): GET /contracts/{address}?chain=…
 *   → { score (0–100), tags[], categories[], … }.
 * - URL risk: POST /url → { riskLevel: high|medium|low|unknown,
 *   description, message }.
 * - 429 means rate limit or compute-unit quota; the free DEMO tier
 *   allows 500 compute units/month, so responses are cached and a
 *   429 starts a cooldown until the reset time when one is given.
 */
import type { AssessContext, InternalFactor, RiskProvider } from './check-v2.js';
import type { ScamFactorSeverity } from './types.js';

export const WEBACY_DEFAULT_BASE_URL = 'https://api.webacy.com';

export type WebacyLevel = 'low' | 'medium' | 'high';

export interface WebacyAddressRisk {
  score: number;
  level: WebacyLevel;
  count: number;
  medium: number;
  high: number;
  isContract: boolean;
  tags: string[];
}

export interface WebacyContractRisk {
  score: number;
  level: WebacyLevel;
  tags: string[];
}

export interface WebacyUrlRisk {
  riskLevel: 'high' | 'medium' | 'low' | 'unknown';
  description: string;
}

export type WebacyFetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface WebacyClientOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchFn?: WebacyFetchFn;
  timeoutMs?: number;
  cacheTtlMs?: number;
  now?: () => number;
}

const defaultFetch: WebacyFetchFn = (url, init) => fetch(url, init);

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function strList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

/** Webacy score bands: 0–23 low, 23.1–50 medium, 50.1–100 high. */
export function webacyLevelForScore(score: number): WebacyLevel {
  if (score > 50) return 'high';
  if (score > 23) return 'medium';
  return 'low';
}

function issueTags(issues: unknown): string[] {
  if (!Array.isArray(issues)) return [];
  const tags: string[] = [];
  for (const issue of issues) {
    if (issue && typeof issue === 'object') {
      tags.push(...strList((issue as Record<string, unknown>).tags));
    }
  }
  return [...new Set(tags)];
}

interface CacheEntry {
  at: number;
  value: unknown;
}

/**
 * Minimal Webacy REST client. Every method returns null instead of
 * throwing: null means "no verdict", and callers must not read it
 * as a safe result.
 */
export class WebacyClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchFn: WebacyFetchFn;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly now: () => number;
  private readonly cache = new Map<string, CacheEntry>();
  private cooldownUntil = 0;

  constructor(options: WebacyClientOptions = {}) {
    this.apiKey = (options.apiKey ?? '').trim();
    this.baseUrl = (options.baseUrl ?? WEBACY_DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fetchFn = options.fetchFn ?? defaultFetch;
    this.timeoutMs = options.timeoutMs ?? 4000;
    this.cacheTtlMs = options.cacheTtlMs ?? 15 * 60_000;
    this.now = options.now ?? Date.now;
  }

  get enabled(): boolean {
    return this.apiKey.length > 0;
  }

  private async request(path: string, init: RequestInit = {}): Promise<unknown> {
    if (!this.enabled) return null;
    const now = this.now();
    if (now < this.cooldownUntil) return null;

    const cacheKey = `${init.method ?? 'GET'} ${path} ${typeof init.body === 'string' ? init.body : ''}`;
    const cached = this.cache.get(cacheKey);
    if (cached && now - cached.at < this.cacheTtlMs) return cached.value;

    let value: unknown = null;
    try {
      const response = await this.fetchFn(`${this.baseUrl}${path}`, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          'x-api-key': this.apiKey,
          accept: 'application/json',
          ...(init.body ? { 'content-type': 'application/json' } : {}),
          ...(init.headers ?? {}),
        },
      });
      if (response.status === 429) {
        this.startCooldown(await response.json().catch(() => null));
        return null;
      }
      if (!response.ok) return null;
      value = await response.json().catch(() => null);
    } catch {
      return null;
    }

    if (value !== null) this.cache.set(cacheKey, { at: now, value });
    return value;
  }

  private startCooldown(body: unknown): void {
    let until = this.now() + 60 * 60_000; // default: 1h
    const details =
      body && typeof body === 'object' ? (body as Record<string, unknown>).details : null;
    const resetAt =
      details && typeof details === 'object'
        ? (details as Record<string, unknown>).resetAt
        : null;
    if (typeof resetAt === 'string') {
      const parsed = Date.parse(resetAt);
      if (Number.isFinite(parsed) && parsed > this.now()) until = parsed;
    }
    this.cooldownUntil = until;
  }

  /** GET /addresses/{address} — threat risks for a wallet/token/contract. */
  async addressRisk(address: string, chain: 'eth' | 'sol'): Promise<WebacyAddressRisk | null> {
    const body = await this.request(
      `/addresses/${encodeURIComponent(address)}?chain=${chain}`,
    );
    if (!body || typeof body !== 'object') return null;
    const record = body as Record<string, unknown>;
    const score = num(record.overallRisk);
    if (score === null) return null;
    return {
      score,
      level: webacyLevelForScore(score),
      count: num(record.count) ?? 0,
      medium: num(record.medium) ?? 0,
      high: num(record.high) ?? 0,
      isContract:
        record.isContract === true ||
        (typeof record.addressType === 'string' && record.addressType.toUpperCase() === 'CONTRACT'),
      tags: issueTags(record.issues),
    };
  }

  /** GET /contracts/{address} — smart-contract risk (EVM chains only). */
  async contractRisk(address: string, chain: 'eth' = 'eth'): Promise<WebacyContractRisk | null> {
    const body = await this.request(
      `/contracts/${encodeURIComponent(address)}?chain=${chain}`,
    );
    if (!body || typeof body !== 'object') return null;
    const record = body as Record<string, unknown>;
    const score = num(record.score) ?? num(record.overallRisk);
    if (score === null) return null;
    return {
      score,
      level: webacyLevelForScore(score),
      tags: [...new Set([...strList(record.tags), ...issueTags(record.issues)])],
    };
  }

  /** POST /url — phishing/malware verdict for a URL. */
  async urlRisk(url: string): Promise<WebacyUrlRisk | null> {
    const body = await this.request('/url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
    if (!body || typeof body !== 'object') return null;
    const record = body as Record<string, unknown>;
    const riskLevel = record.riskLevel;
    if (
      riskLevel !== 'high' &&
      riskLevel !== 'medium' &&
      riskLevel !== 'low' &&
      riskLevel !== 'unknown'
    ) {
      return null;
    }
    return {
      riskLevel,
      description: typeof record.description === 'string' ? record.description : '',
    };
  }
}

// ---------------------------------------------------------------------------
// Scam-check provider
// ---------------------------------------------------------------------------

function webacyFactor(
  id: string,
  severity: ScamFactorSeverity,
  points: number,
  detail: string,
  extra: Partial<InternalFactor> = {},
): InternalFactor {
  return { id, severity, detail, key: id, points, source: 'v2', ...extra };
}

function tagSuffix(tags: string[]): string {
  return tags.length > 0 ? ` Tags: ${tags.slice(0, 5).join(', ')}.` : '';
}

/** Hosts whose reputation the heuristic engine already establishes. */
const WEBACY_SKIP_HOSTS = new Set([
  'telegram.org',
  't.me',
  'telegram.me',
  'telegram.dog',
  'minibazaar.app',
  'www.minibazaar.app',
]);

/**
 * Turns Webacy verdicts into scam-check factors. Registered only
 * when an API key is configured; any Webacy failure contributes no
 * factors, leaving the heuristic result untouched.
 */
export class WebacyProvider implements RiskProvider {
  name = 'webacy';

  constructor(private readonly client: WebacyClient) {}

  async assess(ctx: AssessContext): Promise<InternalFactor[]> {
    try {
      switch (ctx.parsed.inputType) {
        case 'wallet-evm':
          return await this.assessEvm(ctx);
        case 'wallet-solana':
          return await this.assessSolana(ctx);
        case 'url':
          return await this.assessUrl(ctx);
        default:
          // Telegram handles, TON addresses (no TON chain on the
          // Webacy address endpoint) and unknown inputs: no call.
          return [];
      }
    } catch {
      return [];
    }
  }

  private addressFactors(risk: WebacyAddressRisk): InternalFactor[] {
    const data = {
      score: Math.round(risk.score),
      issues: risk.count,
      high: risk.high,
      medium: risk.medium,
      ...(risk.tags.length > 0 ? { tags: risk.tags.slice(0, 5).join(', ') } : {}),
    };
    if (risk.level === 'high') {
      return [
        webacyFactor(
          'webacy_address_high_risk',
          'danger',
          Math.round(risk.score * 0.5),
          `Webacy rates this address high risk (${Math.round(risk.score)}/100, ${risk.count} issue(s), ${risk.high} high severity).${tagSuffix(risk.tags)}`,
          { data, ...(risk.high >= 1 ? { hardDanger: true } : {}) },
        ),
      ];
    }
    if (risk.level === 'medium') {
      return [
        webacyFactor(
          'webacy_address_medium_risk',
          'warn',
          Math.round(risk.score * 0.4),
          `Webacy rates this address medium risk (${Math.round(risk.score)}/100, ${risk.count} issue(s)).${tagSuffix(risk.tags)}`,
          { data },
        ),
      ];
    }
    return [
      webacyFactor(
        'webacy_address_low_risk',
        'info',
        -10,
        `Webacy rates this address low risk (${Math.round(risk.score)}/100).`,
        { data, positiveEvidence: true },
      ),
    ];
  }

  private contractFactors(risk: WebacyContractRisk): InternalFactor[] {
    const data = {
      score: Math.round(risk.score),
      ...(risk.tags.length > 0 ? { tags: risk.tags.slice(0, 5).join(', ') } : {}),
    };
    if (risk.level === 'high') {
      return [
        webacyFactor(
          'webacy_contract_high_risk',
          'danger',
          Math.round(risk.score * 0.3),
          `Webacy rates this contract high risk (${Math.round(risk.score)}/100).${tagSuffix(risk.tags)}`,
          { data },
        ),
      ];
    }
    if (risk.level === 'medium') {
      return [
        webacyFactor(
          'webacy_contract_medium_risk',
          'warn',
          Math.round(risk.score * 0.2),
          `Webacy rates this contract medium risk (${Math.round(risk.score)}/100).${tagSuffix(risk.tags)}`,
          { data },
        ),
      ];
    }
    return [
      webacyFactor(
        'webacy_contract_low_risk',
        'info',
        -5,
        `Webacy rates this contract low risk (${Math.round(risk.score)}/100).`,
        { data },
      ),
    ];
  }

  private async assessEvm(ctx: AssessContext): Promise<InternalFactor[]> {
    if (ctx.walletBlocklisted || ctx.parsed.wallet?.valid !== true) return [];
    const address = ctx.parsed.normalized;
    const risk = await this.client.addressRisk(address, 'eth');
    if (!risk) return [];
    const factors = this.addressFactors(risk);
    if (risk.isContract) {
      const contract = await this.client.contractRisk(address, 'eth');
      if (contract) factors.push(...this.contractFactors(contract));
    }
    return factors;
  }

  private async assessSolana(ctx: AssessContext): Promise<InternalFactor[]> {
    if (ctx.walletBlocklisted || ctx.parsed.wallet?.valid !== true) return [];
    const risk = await this.client.addressRisk(ctx.parsed.normalized, 'sol');
    return risk ? this.addressFactors(risk) : [];
  }

  private async assessUrl(ctx: AssessContext): Promise<InternalFactor[]> {
    const url = ctx.parsed.url;
    if (!url) return [];
    // Never send private/internal targets to a third party, and do
    // not spend compute units re-verifying known official hosts.
    if (ctx.urlResolution?.blockedPrivate) return [];
    const target = ctx.urlResolution?.ok ? ctx.urlResolution.finalUrl : url.href;
    let host: string;
    try {
      host = new URL(target).hostname.toLowerCase();
    } catch {
      return [];
    }
    if (WEBACY_SKIP_HOSTS.has(host)) return [];

    const risk = await this.client.urlRisk(target);
    if (!risk) return [];
    switch (risk.riskLevel) {
      case 'high':
        return [
          webacyFactor(
            'webacy_url_phishing',
            'danger',
            45,
            `Webacy flags this link as known phishing or blocklisted.${risk.description ? ` ${risk.description}` : ''}`,
            { hardDanger: true },
          ),
        ];
      case 'medium':
        return [
          webacyFactor(
            'webacy_url_lookalike',
            'danger',
            25,
            `Webacy flags this link as a possible lookalike of a known project's domain.${risk.description ? ` ${risk.description}` : ''}`,
          ),
        ];
      case 'low':
        return [
          webacyFactor(
            'webacy_url_known_site',
            'info',
            -15,
            'Webacy recognizes this link as a known project site.',
            { positiveEvidence: true },
          ),
        ];
      default:
        return [
          webacyFactor(
            'webacy_url_no_verdict',
            'info',
            0,
            'Webacy has no verdict for this link; that is not a safety signal.',
          ),
        ];
    }
  }
}
