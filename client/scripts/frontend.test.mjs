// Frontend audit regression tests (15 Dec 2026). Run:
//   npm run test:frontend
// Covers the Pages middleware routing behaviour (private routes,
// /apps aliases, SPA fallback) with a mocked context, plus static
// guards for the service worker, redirects, i18n count labels,
// semantic-search abort wiring and mobile CSS. No network, no DOM.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const clientDir = join(here, '..');
const repoDir = join(clientDir, '..');
const read = (path) => readFileSync(path, 'utf8');

const middlewares = [
  ['functions/_middleware.js', await import(join(repoDir, 'functions/_middleware.js'))],
  ['client/functions/_middleware.js', await import(join(clientDir, 'functions/_middleware.js'))],
];

function mockContext(path, nextResponse) {
  return {
    request: new Request(`https://minibazaar.app${path}`),
    next: async () => nextResponse,
    env: {
      ASSETS: {
        fetch: async () =>
          new Response('<!doctype html><title>shell</title>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          }),
      },
    },
  };
}

for (const [name, mw] of middlewares) {
  test(`${name}: private routes serve shell without trailing slash`, async () => {
    for (const path of ['/signin', '/account', '/settings', '/ar/signin', '/en/account', '/en/settings/']) {
      // Even if Pages would 308 home, middleware must intercept first.
      const res = await mw.onRequest(
        mockContext(path, new Response(null, { status: 308, headers: { location: '/' } })),
      );
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow', path);
      assert.match(res.headers.get('cache-control'), /no-store/, path);
      assert.match(await res.text(), /shell/, path);
    }
  });

  test(`${name}: /apps aliases redirect to localized /search`, async () => {
    const cases = {
      '/apps': '/search/',
      '/fa/apps': '/search/',
      '/ar/apps': '/ar/search/',
      '/en/apps/': '/en/search/',
    };
    for (const [path, target] of Object.entries(cases)) {
      const res = await mw.onRequest(mockContext(`${path}?q=wallet`, new Response('x', { status: 404 })));
      assert.equal(res.status, 301, path);
      const location = new URL(res.headers.get('location'));
      assert.equal(location.pathname, target, path);
      assert.equal(location.search, '?q=wallet', path);
    }
  });

  test(`${name}: SPA fallback only for known prefixes`, async () => {
    const notFound = () => new Response('404', { status: 404 });
    for (const path of ['/app/new-slug', '/en/developer/new', '/check/somebot']) {
      const res = await mw.onRequest(mockContext(path, notFound()));
      assert.equal(res.status, 200, path);
    }
    const res = await mw.onRequest(mockContext('/no-such-page', notFound()));
    assert.equal(res.status, 404);
  });

  test(`${name}: trailing-slash redirects pass through, home redirects rescued`, async () => {
    const slash = await mw.onRequest(
      mockContext(
        '/app/kalameh',
        new Response(null, { status: 308, headers: { location: '/app/kalameh/' } }),
      ),
    );
    assert.equal(slash.status, 308);
    const home = await mw.onRequest(
      mockContext('/app/unknown', new Response(null, { status: 308, headers: { location: '/' } })),
    );
    assert.equal(home.status, 200);
  });
}

test('both middleware copies stay identical', () => {
  assert.equal(
    read(join(repoDir, 'functions/_middleware.js')),
    read(join(clientDir, 'functions/_middleware.js')),
  );
});

test('_redirects: /apps aliases precede the /fa/* rescue', () => {
  const redirects = read(join(clientDir, 'public/_redirects'));
  assert.ok(redirects.indexOf('/fa/apps /search/ 301') > -1);
  assert.ok(redirects.indexOf('/fa/apps /search/ 301') < redirects.indexOf('/fa/* /:splat 301'));
  assert.ok(redirects.includes('/ar/apps /ar/search/ 301'));
  assert.ok(redirects.includes('/en/apps /en/search/ 301'));
});

test('no internal link points at /fa/apps or bare /apps', () => {
  const sources = [
    'src/pages/Home.tsx',
    'src/pages/HomeSections.tsx',
    'src/components/Header.tsx',
    'src/components/Footer.tsx',
    'scripts/prerender.mjs',
  ];
  for (const file of sources) {
    const text = read(join(clientDir, file));
    assert.ok(!/['"`]\/(fa\/)?apps['"`]/.test(text), file);
    assert.ok(!/href="\/fa\/apps/.test(text), file);
  }
  assert.match(read(join(clientDir, 'src/pages/Home.tsx')), /lp\('\/search'\)[^<]*home\.seeAllApps|home\.seeAllApps/);
});

test('service worker never caches private API, SWRs non-hashed images', () => {
  const sw = read(join(clientDir, 'public/sw.js'));
  assert.match(sw, /minibazaar-v2/);
  // Allowlist only: no blanket /api/ caching branch.
  assert.match(sw, /PUBLIC_API/);
  assert.ok(!sw.includes("startsWith('/api/auth')") || sw.includes('network only'));
  for (const priv of ['auth', 'admin', 'wishlist']) {
    assert.ok(!new RegExp(`PUBLIC_API[\\s\\S]*?/api/${priv}`).test(sw.split('];')[0]), priv);
  }
  assert.match(sw, /x-admin-token/);
  assert.match(sw, /no-store/);
  assert.match(sw, /stale-while-revalidate|Non-hashed images/);
  assert.match(sw, /mb-clear-api-cache/);
});

test('semantic search is abortable and never auto-retried', () => {
  const api = read(join(clientDir, 'src/lib/api.ts'));
  assert.match(api, /fetchSearchSlugs\(query: string, signal\?: AbortSignal\)/);
  assert.match(api, /retries: 0/);
  assert.match(api, /waking: false/);
  assert.match(api, /fields: 'slug', limit: '50'/);
  const browse = read(join(clientDir, 'src/pages/Browse.tsx'));
  assert.match(browse, /new AbortController\(\)/);
  assert.match(browse, /controller\.abort\(\)/);
  assert.match(browse, /semanticPending/);
});

test('connecting pill is dismissible and background fetches do not drive it', () => {
  const states = read(join(clientDir, 'src/components/States.tsx'));
  assert.match(states, /waking-banner-close/);
  assert.match(states, /20_000/);
  const api = read(join(clientDir, 'src/lib/api.ts'));
  assert.match(api, /'\/api\/auth\/me', \{ waking: false/);
});

test('count labels clarify language pool vs full catalog in all locales', () => {
  for (const file of ['src/i18n/fa.ts', 'src/i18n/ar.ts', 'src/i18n/en.ts']) {
    const text = read(join(clientDir, file));
    for (const key of ['home.statGreenPool', 'home.statTotalCatalog', 'state.dismissConnecting',
      'detail.featuresNotLocalized', 'detail.noScreenshotsTitle', 'filter.langDefault']) {
      assert.ok(text.includes(`'${key}'`), `${file} ${key}`);
    }
  }
  assert.match(read(join(clientDir, 'src/i18n/en.ts')), /full catalog/);
});

test('EN features never fall back to Persian', () => {
  const lang = read(join(clientDir, 'src/lib/lang.ts'));
  assert.match(lang, /locale === 'en'\) return app\.featuresEn/);
  assert.ok(!/en\.length > 0 \? en : fa/.test(lang));
  const prerender = read(join(clientDir, 'scripts/prerender.mjs'));
  assert.ok(!prerender.includes('app.featuresFa.map') || prerender.indexOf('featuresEn') > -1);
  assert.match(prerender, /not available in English yet/);
});

test('developer unknown page is noindex; lightbox traps focus', () => {
  assert.match(read(join(clientDir, 'src/pages/Developer.tsx')), /useNoIndex\(!loading/);
  const detail = read(join(clientDir, 'src/pages/AppDetail.tsx'));
  assert.match(detail, /lightboxTriggerRef\.current\?\.focus\(\)/);
  assert.match(detail, /event\.key !== 'Tab'/);
  assert.match(detail, /screenshot-placeholder/);
});

test('mobile CSS: chip scrollbar hidden, header links do not compress', () => {
  const css = read(join(clientDir, 'src/styles.css'));
  assert.match(css, /\.category-chips::-webkit-scrollbar/);
  assert.match(css, /scrollbar-width: none/);
  assert.match(css, /\.desktop-nav \.nav-link \{ flex: 0 0 auto; \}/);
  assert.match(css, /@media \(max-width: 430px\)/);
});

test('duplicate language filter option removed', () => {
  const browse = read(join(clientDir, 'src/pages/Browse.tsx'));
  assert.match(browse, /filter\(\(code\) => code !== locale\)/);
  assert.match(browse, /filter\.langDefault/);
});
