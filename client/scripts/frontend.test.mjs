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
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const clientDir = join(here, '..');
const repoDir = join(clientDir, '..');
const read = (path) => readFileSync(path, 'utf8');

const middlewares = [
  ['functions/_middleware.js', await import(join(repoDir, 'functions/_middleware.js'))],
  ['client/functions/_middleware.js', await import(join(clientDir, 'functions/_middleware.js'))],
];

const badgeFunctions = [
  ['functions/badge/[[path]].js', await import(pathToFileURL(join(repoDir, 'functions/badge/[[path]].js')))],
  ['client/functions/badge/[[path]].js', await import(pathToFileURL(join(clientDir, 'functions/badge/[[path]].js')))],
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
      // Neutralized shell: brand title, never the home static body.
      assert.match(await res.text(), /مینی‌بازار|ميني بازار|MiniBazaar/, path);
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
  assert.match(sw, /minibazaar-v4/);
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
  assert.match(api, /fetchSearchSlugs\(\s*query: string,\s*signal\?: AbortSignal,\s*lang\?: string,/);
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

test('hamburger drawer portals to body above bottom nav, traps focus', () => {
  const menu = read(join(clientDir, 'src/components/HamburgerMenu.tsx'));
  assert.match(menu, /createPortal\(/);
  assert.match(menu, /document\.body/);
  assert.match(menu, /aria-modal="true"/);
  assert.match(menu, /event\.key !== 'Tab'/);
  assert.match(menu, /document\.documentElement\.style\.overflow = 'hidden'/);
  const header = read(join(clientDir, 'src/components/Header.tsx'));
  // Button is a header flex item (cannot detach); only the drawer
  // portals to body, escaping the header backdrop-filter block.
  assert.ok(header.indexOf('<div className="container header-inner">') < header.indexOf('<HamburgerMenu />'));
  assert.match(header, /shortLabels/);
  const css = read(join(clientDir, 'src/styles.css'));
  assert.match(css, /\.hamburger-drawer \{[^}]*z-index: 1000;[^}]*height: 100dvh;/s);
  assert.match(css, /\.mobile-nav-link small \{[^}]*white-space: nowrap;/s);
});

/* --- First-paint / deep-link stability (15 Dec 2026) --- */

test('every DictGate route triggers immediate fa-rest load', () => {
  const app = read(join(clientDir, 'src/App.tsx'));
  const i18n = read(join(clientDir, 'src/i18n/index.tsx'));
  const regexLine = i18n.match(/const FA_REST_ROUTE = \/\^\\\/\(ar\\\/\|en\\\/\)\?\(([^)]+)\)/);
  assert.ok(regexLine, 'FA_REST_ROUTE not found');
  const covered = new Set(regexLine[1].split('|'));
  // Routes wrapped in <DictGate> in App.tsx (path="x" element={<DictGate>).
  const gated = [...app.matchAll(/path="([a-z-]+)(?:\/[^"]*)?" element=\{<DictGate>/g)].map((m) => m[1]);
  assert.ok(gated.length >= 15, `gated routes found: ${gated.length}`);
  for (const route of gated) {
    assert.ok(covered.has(route), `DictGate route /${route} missing from FA_REST_ROUTE (6s loading card)`);
  }
  assert.ok(covered.has('signin'));
});

test('dictionary chunk failure cannot gate pages forever', () => {
  const i18n = read(join(clientDir, 'src/i18n/index.tsx'));
  assert.match(i18n, /loadFaRest\(onReady, 1\)/);
  assert.match(i18n, /ensureDict\(locale, onReady, 1\)/);
});

test('full CSS applies promptly and immediately on non-home routes', () => {
  const load = read(join(clientDir, 'src/lib/loadFullCss.ts'));
  assert.ok(!load.includes('8000'), '8s deferral must not return');
  assert.match(load, /requestIdleCallback\(\(\) => loadFullCss\(\), \{ timeout: 1000 \}\)/);
  const app = read(join(clientDir, 'src/App.tsx'));
  assert.match(app, /FullCssOnNavigate/);
  assert.match(app, /if \(bare !== '\/'\) loadFullCss\(\)/);
});

test('deep-link route chunks preload in parallel with dictionary', () => {
  const main = read(join(clientDir, 'src/main.tsx'));
  assert.match(main, /preloadRouteChunk/);
  for (const page of ['Browse', 'SignIn', 'Account', 'AppDetail']) {
    assert.ok(main.includes(`import('./pages/${page}')`), page);
  }
});

test('critical CSS carries nav-link padding, desktop gap, sign-in form', () => {
  const home = read(join(clientDir, 'src/critical-home.css'));
  assert.match(home, /\.nav-link\{padding:/);
  assert.match(home, /\.desktop-nav\{gap:6px\}/);
  const base = read(join(clientDir, 'src/critical-base.css'));
  assert.match(base, /\.signin-card/);
  assert.match(base, /\.provider-buttons/);
  assert.match(base, /\.email-auth-form/);
  const css = read(join(clientDir, 'src/styles.css'));
  assert.match(css, /@media \(min-width: 1025px\) \{\s*\.desktop-nav \{ gap: 6px; \}/);
});

test('search count is not asserted while semantic search is pending', () => {
  const browse = read(join(clientDir, 'src/pages/Browse.tsx'));
  assert.match(browse, /loading \|\| searchPending\s*\n?\s*\? t\('browse\.searching'\)/);
  assert.match(browse, /!searchPending && !error && visibleApps\.length === 0/);
});

test('account/settings show loading card, never blank main', () => {
  const account = read(join(clientDir, 'src/pages/Account.tsx'));
  assert.ok(!account.includes('if (!user) return null'));
  assert.equal((account.match(/<LoadingState message=\{t\('common\.loading'\)\} \/>/g) || []).length, 2);
});

test('header sign-in placeholder reserves the resolved box', () => {
  const menu = read(join(clientDir, 'src/components/AccountMenu.tsx'));
  assert.match(menu, /header-signin account-menu-loading/);
  assert.match(menu, /minibazaar-signed-in/);
  const auth = read(join(clientDir, 'src/lib/auth.tsx'));
  assert.match(auth, /localStorage\.setItem\('minibazaar-signed-in', '1'\)/);
  const provider = read(join(clientDir, 'src/components/ProviderButtons.tsx'));
  assert.match(provider, /!config \? \(\s*<div className="google-button-slot" aria-busy="true">/);
});

test('private/SPA shell is neutralized, not the home static body', async () => {
  // Realistic built shape: Vite hoists the module script into
  // <head>; #root is last in <body>, followed by mb-prerender.
  const homeShell =
    '<!doctype html><html lang="fa" dir="rtl"><head><title>home</title>' +
    '<script type="module" crossorigin src="/assets/index.js"></script>' +
    '<script type="application/ld+json">{"@type":"WebSite"}</script></head><body>' +
    '<div id="root"><style>.seo-static{}</style><main class="seo-static"><h1>HOME BODY</h1></main>' +
    '<footer class="seo-static">links</footer></div>' +
    '<script id="mb-prerender" type="application/json">{"apps":[]}</script></body></html>';
  for (const [, mw] of middlewares) {
    const ctx = {
      request: new Request('https://minibazaar.app/en/signin'),
      next: async () => new Response('x', { status: 404 }),
      env: {
        ASSETS: {
          fetch: async () =>
            new Response(homeShell, { status: 200, headers: { 'content-type': 'text/html' } }),
        },
      },
    };
    const res = await mw.onRequest(ctx);
    const body = await res.text();
    assert.equal(res.status, 200);
    assert.ok(!body.includes('HOME BODY'), 'home static body must not paint on /signin');
    assert.ok(!body.includes('mb-prerender'), 'home embedded data must not ship to /signin');
    assert.ok(!body.includes('application/ld+json'), 'home JSON-LD must not ship to /signin');
    assert.match(body, /<html lang="en" dir="ltr">/);
    assert.match(body, /aria-busy="true"/);
    assert.match(body, /Loading…/);
    assert.match(body, /type="module"/, 'module script must survive neutralization');
  }
});

test('index shell has a skeleton and prerender replaces it', () => {
  const index = read(join(clientDir, 'index.html'));
  assert.match(index, /id="root"><main class="container page-main" aria-busy="true">/);
  const prerender = read(join(clientDir, 'scripts/prerender.mjs'));
  assert.ok(prerender.includes('(?=<\\/body>)'), 'prerender root replace anchors on </body>');
});

/* --- Audit fixes 15 Dec 2026 (trust/catalog/RTL pass) --- */

test('trust screened counter is submissions, never the listed total', () => {
  const trust = read(join(clientDir, 'src/pages/Trust.tsx'));
  assert.ok(!trust.includes('embedded.stats?.apps'), 'no listed-total fallback for screened');
  assert.ok(!trust.includes('trust.apps ??'), 'no listed-total fallback for screened');
  assert.ok(!trust.includes('fetchStats'), 'screened never reads /api/stats apps');
  assert.match(read(join(clientDir, 'src/i18n/en.ts')), /'trust\.statScreened': 'submissions screened before listing'/);
  assert.ok(!read(join(clientDir, 'src/i18n/en.ts')).includes('apps screened (full catalog)'));
});

test('EN/AR catalog subtitle does not say Persian', () => {
  assert.match(read(join(clientDir, 'src/i18n/en.ts')), /'browse\.subtitle': 'Sort Mini Apps and bots/);
  const ar = read(join(clientDir, 'src/i18n/ar.ts'));
  assert.ok(!/'browse\.subtitle': '[^']*الفارسية/.test(ar));
});

test('card short/description never fall back across languages', () => {
  const lang = read(join(clientDir, 'src/lib/lang.ts'));
  assert.ok(!lang.includes('return app.shortFa || app.shortAr'), 'EN short must not fall back to Persian');
  assert.ok(!/localizedDescription[\s\S]*?descriptionEn \|\| app\.descriptionFa/.test(lang));
  assert.match(lang, /summaryNotLocalized|no cross-language/);
  for (const file of ['src/i18n/fa.ts', 'src/i18n/ar.ts', 'src/i18n/en.ts']) {
    const text = read(join(clientDir, file));
    assert.ok(text.includes("'detail.summaryNotLocalized'"), file);
    assert.ok(text.includes("'detail.descriptionNotLocalized'"), file);
  }
  assert.match(read(join(clientDir, 'src/components/AppCard.tsx')), /Summary not available in English yet/);
  // Prerendered EN shells carry a real English short.
  assert.match(read(join(clientDir, 'scripts/prerender.mjs')), /shortEn: app\.shortEn \|\| \(app\.descriptionEn/);
});

test('developer/app names are bidi-isolated; duplicate category hidden', () => {
  assert.match(read(join(clientDir, 'src/pages/AppDetail.tsx')), /<bdi>\{localizedDeveloperName\(developer\.name, locale\)\}<\/bdi>/);
  assert.match(read(join(clientDir, 'src/pages/Developer.tsx')), /<bdi>\{localizedDeveloperName\(profile\.name, locale\)\}<\/bdi>/);
  assert.match(read(join(clientDir, 'src/components/AppCard.tsx')), /<bdi>\{localizedName\(app, locale\)\}<\/bdi>/);
  // Admin Tools app in Admin Tools category: chip/meta suppressed.
  assert.match(read(join(clientDir, 'src/components/AppCard.tsx')), /categoryNameByFa\(app\.category\)\.trim\(\)\.toLowerCase\(\) !== localizedName/);
  assert.match(read(join(clientDir, 'src/components/AppRow.tsx')), /categoryNameByFa\(app\.category\)\.trim\(\)\.toLowerCase\(\) !== name/);
});

test('no heart glyph in vote copy; wishlist heart is SVG', () => {
  for (const file of ['src/i18n/fa.ts', 'src/i18n/ar.ts', 'src/i18n/en.ts']) {
    assert.ok(!read(join(clientDir, file)).includes('♥'), file);
  }
  assert.match(read(join(clientDir, 'src/components/WishlistButton.tsx')), /<svg/);
});

test('category pill rail, screenshot contain, RTL letter-spacing CSS', () => {
  const css = read(join(clientDir, 'src/styles.css'));
  const section = css.slice(css.indexOf('Audit fixes 15 Dec 2026 (trust/catalog/RTL pass)'), css.indexOf('Live re-audit fixes 15 Dec 2026'));
  assert.match(section, /\.category-chips \{[^}]*scroll-padding-inline/);
  assert.match(section, /\.screenshot-item img \{[^}]*object-fit: contain/);
  assert.match(section, /\[dir='rtl'\] h1[\s\S]*?letter-spacing: normal/);
  assert.ok(!section.includes('.hamburger'), 'appended section stays out of hamburger/mobile-nav');
  assert.ok(!section.includes('.mobile-nav'), 'appended section stays out of hamburger/mobile-nav');
});

test('ZWNJ survives excerpt/truncate whitespace collapsing', () => {
  const lang = read(join(clientDir, 'src/lib/lang.ts'));
  assert.match(lang, /replace\(\/\[ \\t\\r\\n\\f\\v\]\+\/g, ' '\)/);
  const prerender = read(join(clientDir, 'scripts/prerender.mjs'));
  assert.match(prerender, /ZWNJ \(U\+200C\) is meaningful/);
});

test('footer order/sorts mirror between prerender and React', () => {
  const prerender = read(join(clientDir, 'scripts/prerender.mjs'));
  const footerFn = prerender.slice(prerender.indexOf('function footerLinks'));
  assert.ok(footerFn.indexOf('copy.quickAccess') < footerFn.indexOf('copy.categories'));
  assert.ok(footerFn.indexOf('copy.categories') < footerFn.indexOf('copy.topApps'));
  const footer = read(join(clientDir, 'src/components/Footer.tsx'));
  assert.match(footer, /nativeTier\(a, locale\) - nativeTier\(b, locale\)/);
  assert.match(footer, /countFor\(b\) - countFor\(a\) \|\| a\.localeCompare\(b\)/);
});

test('recently viewed records only after dwell, once per slug', () => {
  const detail = read(join(clientDir, 'src/pages/AppDetail.tsx'));
  assert.match(detail, /setTimeout\(\(\) => recordRecent\(app\.slug\), 1500\)/);
  assert.equal((detail.match(/recordRecent\(/g) || []).length, 1);
});

test('scam result resolves localized catalog name', () => {
  const check = read(join(clientDir, 'src/pages/CheckResult.tsx'));
  assert.match(check, /fetchApp\(catalogSlug\)/);
  assert.match(check, /localizedName\(app, locale\)/);
  assert.ok(!check.includes("{ name: result.catalogMatch.name }"));
});

test('direct search deep link cannot blank main (slim prerender apps)', () => {
  // Embedded slim apps omit description/name fields; matching must
  // treat missing fields as empty text, and a page crash must land
  // in the error boundary, never an empty main.
  const search = read(join(clientDir, 'src/lib/search.ts'));
  assert.match(search, /normalizeText\(value: string \| null \| undefined\)/);
  assert.match(search, /if \(!value\) return '';/);
  const app = read(join(clientDir, 'src/App.tsx'));
  assert.match(app, /<ErrorBoundary>/);
});

test('sign-in placeholder, provider slots and account loading keep their box', () => {
  const styles = read(join(clientDir, 'src/styles.css'));
  assert.match(styles, /span\.header-signin\.account-menu-loading \{\s*width: auto;/);
  assert.match(styles, /\.account-loading \.state-card \{\s*max-width: none;/);
  const provider = read(join(clientDir, 'src/components/ProviderButtons.tsx'));
  assert.match(provider, /provider-slot-loading/);
  assert.match(provider, /telegramWidgetFailed/);
  assert.match(provider, /https:\/\/t\.me\/\$\{config\.telegramBotUsername\}/);
  const auth = read(join(clientDir, 'src/lib/auth.tsx'));
  assert.ok(!auth.includes('Promise.all([\n          fetchAuthConfig()'));
});

test('desktop hamburger aligns with container; trust has no duplicate metric', () => {
  const styles = read(join(clientDir, 'src/styles.css'));
  assert.match(styles, /\.hamburger-btn \{\s*position: relative;/);
  const trust = read(join(clientDir, 'src/pages/Trust.tsx'));
  assert.ok(!trust.includes("['reviewed', counters.greenCheckCount]"));
  const safety = read(join(clientDir, 'src/lib/safety.ts'));
  assert.match(safety, /localizedDeveloperName/);
  assert.match(safety, /'نیما مدرس': 'Nima Modares'/);
});


test('post-d431891 live failures: malformed API, SW v4, provider, trust', () => {
  const api = read(join(clientDir, 'src/lib/api.ts'));
  assert.match(api, /invalid_response/);
  assert.match(api, /Array\.isArray\(data\.categories\)/);
  const browse = read(join(clientDir, 'src/pages/Browse.tsx'));
  assert.match(browse, /Array\.isArray\(categories\)/);
  const sw = read(join(clientDir, 'public/sw.js'));
  assert.match(sw, /minibazaar-v4/);
  assert.match(sw, /responseAllowsCaching\(response, true\)/);
  assert.match(read(join(clientDir, 'public/_headers')), /\/sw\.js\s+Cache-Control: no-cache, no-store, must-revalidate/);
  const main = read(join(clientDir, 'src/main.tsx'));
  assert.match(main, /updateViaCache: 'none'/);
  assert.match(main, /registration\.update\(\)/);
  const provider = read(join(clientDir, 'src/components/ProviderButtons.tsx'));
  assert.match(provider, /rect\.width >= 120/);
  assert.match(provider, /provider-widget-inner/);
  assert.ok(provider.indexOf('renderButton(googleButtonRef.current') < provider.indexOf('setGoogleReady(true)'));
  const trust = read(join(clientDir, 'src/pages/Trust.tsx'));
  assert.equal((trust.match(/trust\.kicker/g) || []).length, 1);
  const header = read(join(clientDir, 'src/components/Header.tsx'));
  assert.ok(header.indexOf('<div className="container header-inner">') < header.indexOf('<HamburgerMenu />'));
});

test('detail duplicates removed; sign-in inputs have localized placeholders', () => {
  const detail = read(join(clientDir, 'src/pages/AppDetail.tsx'));
  // One green-check trust line (hero) only; the security section
  // keeps its earned-status line + scan-history date, no repeat.
  assert.equal((detail.match(/<GreenCheckTrustLine/g) || []).length, 1);
  // Category never repeats the app name (Admin Tools · Admin Tools)
  // in the hero chip, document title, or developer-apps chips.
  assert.match(detail, /categoryNameByFa\(app\.category\)\.trim\(\)\.toLowerCase\(\) !== appName/);
  assert.match(detail, /categoryLabel\.trim\(\)\.toLowerCase\(\) === name\.trim\(\)\.toLowerCase\(\)/);
  assert.match(detail, /otherCategory\.trim\(\)\.toLowerCase\(\) === otherName/);
  const provider = read(join(clientDir, 'src/components/ProviderButtons.tsx'));
  for (const key of ['emailPlaceholder', 'passwordPlaceholder', 'displayNamePlaceholder']) {
    // passwordPlaceholder sits in a rotating/new-password ternary.
    assert.match(provider, new RegExp(`placeholder=\\{[\\s\\S]{0,200}?t\\('account\\.${key}'\\)`));
    for (const locale of ['en', 'fa', 'ar']) {
      const dict = read(join(clientDir, `src/i18n/${locale}.ts`));
      assert.match(dict, new RegExp(`'account\\.${key}':`));
    }
    // Runtime FA loads generated fa-core/fa-rest, never canonical
    // fa.ts: the placeholder keys must exist in a runtime chunk or
    // the FA sign-in form renders the raw message key.
    const faRuntime =
      read(join(clientDir, 'src/i18n/fa-core.ts')) +
      read(join(clientDir, 'src/i18n/fa-rest.ts'));
    assert.match(faRuntime, new RegExp(`'account\\.${key}':`));
  }
  // check-i18n must keep guarding the generated-chunk partition.
  const checkI18n = read(join(clientDir, 'scripts/check-i18n.mjs'));
  assert.match(checkI18n, /missing in fa runtime chunks/);
});

/* --- Frontend audit pass 15 Dec 2026 (meta/reviews/card/nav) --- */

test('reviews route prerenders and sitemaps in all locales', () => {
  const prerender = read(join(clientDir, 'scripts/prerender.mjs'));
  assert.match(prerender, /parseHonestReviews/);
  assert.match(prerender, /for \(const locale of \['fa', 'ar', 'en'\]\) \{\s*const prefix = localePrefix\(locale\);\s*const path = `\$\{prefix\}\/reviews`;/);
  for (const path of ["'/reviews'", "'/ar/reviews'", "'/en/reviews'"]) {
    assert.ok(prerender.includes(`path: ${path},`), path);
  }
  // Unknown category is a real NotFound, not an empty catalog.
  const browse = read(join(clientDir, 'src/pages/Browse.tsx'));
  assert.match(browse, /if \(slug && categories\.length > 0 && !activeCategory\) \{\s*return <NotFoundPage \/>;/);
});

test('central meta stack: single tags, exact restore, no home overwrite', () => {
  const meta = read(join(clientDir, 'src/lib/page-meta.ts'));
  assert.match(meta, /existing\.slice\(1\)/); // duplicate singletons removed
  assert.match(meta, /canonicalUrl/);
  assert.match(meta, /stack\.delete\(id\)/);
  const i18n = read(join(clientDir, 'src/i18n/index.tsx'));
  assert.ok(!i18n.includes("document.title = translate(locale, 'meta.homeTitle')"),
    'dictionary load must never stamp the home title over a lazy page');
  const app = read(join(clientDir, 'src/App.tsx'));
  assert.match(app, /function RouteMeta\(\)/);
  assert.match(app, /setPageMeta\('route', meta\)/);
  assert.match(app, /meta\.canonical = null/); // unknown route claims no canonical
  // No page appends its own robots meta anymore.
  for (const file of ['src/pages/NotFound.tsx', 'src/lib/auth.tsx', 'src/components/Footer.tsx']) {
    const text = read(join(clientDir, file));
    assert.ok(!text.includes("createElement('meta')"), file);
    assert.ok(!text.includes('robotsFlipped'), file);
  }
  assert.match(read(join(clientDir, 'src/lib/auth.tsx')), /setPageMeta\('noindex'/);
});

test('SW v4 does not cache personalized reviews', () => {
  const sw = read(join(clientDir, 'public/sw.js'));
  const allowlist = sw.slice(sw.indexOf('const PUBLIC_API'), sw.indexOf('];', sw.indexOf('const PUBLIC_API')));
  assert.ok(!allowlist.includes('reviews'), 'reviews must stay out of PUBLIC_API');
  assert.match(sw, /minibazaar-v4/);
});

test('trust/home counters merge over embedded snapshot', () => {
  const trust = read(join(clientDir, 'src/pages/Trust.tsx'));
  assert.match(trust, /setCounters\(\(prev\) => \{/);
  assert.ok(!trust.includes('setCounters(next);'), 'live fetch must not blank embedded counters');
  const home = read(join(clientDir, 'src/pages/Home.tsx'));
  assert.match(home, /setScamStats\(\(prev\) => \{/);
  assert.match(home, /if \(appRows\.length\) setAllApps\(appRows\);/);
});

test('sign-in errors localized; next strictly validated; telegram contrast', () => {
  const provider = read(join(clientDir, 'src/components/ProviderButtons.tsx'));
  assert.ok(!provider.includes('err instanceof ApiError ? err.message'));
  assert.match(provider, /errorMessage\(err, 'account\.errorGeneric'\)/);
  const signin = read(join(clientDir, 'src/pages/SignIn.tsx'));
  assert.match(signin, /errorMessage\(err, 'account\.magicInvalid'\)/);
  assert.match(signin, /export function safeNextPath/);
  assert.match(signin, /startsWith\('\/\/'\)/);
  assert.match(signin, /url\.origin !== 'https:\/\/minibazaar\.app'/);
  const css = read(join(clientDir, 'src/styles.css'));
  assert.ok(!css.includes('linear-gradient(135deg, #2aabee, #229ed9)'),
    'white on telegram blue was ~2.6:1');
  assert.match(css, /\.button-telegram \{[^}]*#14719f/);
});

test('app card has no nested interactive; bottom nav has five items', () => {
  const card = read(join(clientDir, 'src/components/AppCard.tsx'));
  assert.match(card, /<article className=\{featured \? 'app-card featured-card' : 'app-card'\}>/);
  assert.match(card, /className="app-card-link"/);
  const css = read(join(clientDir, 'src/styles.css'));
  assert.match(css, /\.app-card-link::after \{[^}]*position: absolute; inset: 0;/);
  assert.match(css, /\.app-card-wishlist \{[^}]*z-index: 2;/);
  const header = read(join(clientDir, 'src/components/Header.tsx'));
  const mobile = [...header.matchAll(/\{ to: '([^']+)', labelKey: '[^']+', icon: [^}]+?\}/g)]
    .filter((m) => !m[0].includes('mobile: false'));
  assert.equal(mobile.length, 5, `mobile nav items: ${mobile.map((m) => m[1])}`);
  assert.ok(!css.includes('repeat(9, minmax(0, 1fr))'));
  assert.ok(!css.includes('repeat(7, minmax(0, 1fr))'));
});

test('drawer inert + aria-controls + menu param cleanup; scroll restoration', () => {
  const menu = read(join(clientDir, 'src/components/HamburgerMenu.tsx'));
  assert.match(menu, /setAttribute\('inert', ''\)/);
  assert.match(menu, /removeAttribute\('inert'\)/);
  assert.match(menu, /aria-controls=\{`hamburger-submenu-\$\{index\}`\}/);
  assert.match(menu, /searchParams\.delete\('menu'\)/);
  const app = read(join(clientDir, 'src/App.tsx'));
  assert.match(app, /useNavigationType/);
  assert.match(app, /scrollPositions\.get\(location\.key\)/);
  assert.match(app, /getElementById\('main-content'\)\?\.focus/);
});

test('browse debounce stale/unmount, collection preserve, semantic locale', () => {
  const browse = read(join(clientDir, 'src/pages/Browse.tsx'));
  assert.match(browse, /setSearchParams\(\s*\(prev\) =>/);
  assert.match(browse, /useEffect\(\s*\(\) => \(\) => \{\s*if \(debounceRef\.current\) window\.clearTimeout/);
  assert.match(browse, /params\.set\('collection', collection\)/);
  assert.match(browse, /langFilter === 'any' \? undefined : langFilter \|\| locale/);
  assert.match(browse, /type="search"/);
  assert.match(browse, /enterKeyHint="search"/);
  const api = read(join(clientDir, 'src/lib/api.ts'));
  assert.match(api, /if \(lang\) params\.set\('lang', lang\);/);
});

test('safe external urls, storage guards, dead discovery.js removed', () => {
  const safety = read(join(clientDir, 'src/lib/safety.ts'));
  assert.match(safety, /export function safeExternalUrl/);
  assert.match(safety, /url\.protocol !== 'https:'/);
  assert.match(safety, /telegramOnly/);
  const profile = read(join(clientDir, 'src/lib/app-profile.ts'));
  assert.match(profile, /safeExternalUrl\(app\.deepLink, \{ telegramOnly: true \}\)/);
  const detail = read(join(clientDir, 'src/pages/AppDetail.tsx'));
  assert.match(detail, /function readVoted/);
  assert.ok(!detail.includes("setVoted(window.localStorage.getItem"));
  assert.throws(() => read(join(clientDir, 'public/discovery.js')));
});

test('404 single h1; manifest icons; payload quick wins', () => {
  const prerender = read(join(clientDir, 'scripts/prerender.mjs'));
  assert.match(prerender, /const heading = !trilingual \|\| loc === locale \? 'h1' : 'h2';/);
  assert.match(prerender, /footer: footerDataFor\(locale\)/);
  const manifest = JSON.parse(read(join(clientDir, 'public/manifest.webmanifest')));
  const sizes = manifest.icons.map((icon) => `${icon.purpose ?? 'any'}:${icon.sizes}`);
  assert.ok(sizes.includes('any:192x192'));
  assert.ok(sizes.includes('maskable:512x512'));
  const index = read(join(clientDir, 'index.html'));
  assert.ok(!index.includes('onrender.com'), 'no direct Render preconnect');
  const i18n = read(join(clientDir, 'src/i18n/index.tsx'));
  assert.match(i18n, /if \(locale !== 'fa'\) \{\s*loadServerMessages/);
  const footer = read(join(clientDir, 'src/components/Footer.tsx'));
  assert.match(footer, /fetchApps\(\{ lang: locale, sort: 'top', limit: 24 \}\)/);
  assert.match(footer, /embedded\?\.footer\?\.topApps/);
});

/* --- Middleware SEO neutralization + badge cache (15 Dec 2026) --- */

// Realistic prerendered home shell: same head shape prerender.mjs
// emits for dist/index.html (index robots with preview directives,
// home canonical + hreflang set, full OG/Twitter), with a few tags
// deliberately attribute-reordered / single-quoted so the
// neutralization cannot rely on one exact spelling.
const HOME_SHELL =
  '<!doctype html><html lang="fa" dir="rtl"><head>' +
  '<meta charset="UTF-8" />' +
  '<meta name="google-site-verification" content="verify-token" />' +
  '<meta name="viewport" content="width=device-width, initial-scale=1.0" />' +
  '<meta\n  name="description"\n  content="HOME DESCRIPTION"\n/>' +
  '<meta content="index,follow,max-image-preview:large,max-snippet:-1" name="robots" />' +
  '<link href="https://minibazaar.app/" rel="canonical" />' +
  "<link rel='alternate' hreflang='fa' href='https://minibazaar.app/' />" +
  '<link rel="alternate" hreflang="ar" href="https://minibazaar.app/ar/" />' +
  '<link rel="alternate" hreflang="en" href="https://minibazaar.app/en/" />' +
  '<link rel="alternate" hreflang="x-default" href="https://minibazaar.app/" />' +
  '<meta property="og:type" content="website" />' +
  '<meta property="og:site_name" content="مینی‌بازار · ميني بازار" />' +
  '<meta property="og:locale" content="fa_IR" />' +
  '<meta property="og:locale:alternate" content="ar_AR" />' +
  '<meta content="HOME OG TITLE" property="og:title" />' +
  '<meta property="og:description" content="HOME OG DESCRIPTION" />' +
  '<meta property="og:image" content="https://minibazaar.app/og-image.png" />' +
  '<meta property="og:image:alt" content="HOME OG TITLE" />' +
  '<meta property="og:image:width" content="1280" />' +
  '<meta property="og:url" content="https://minibazaar.app/" />' +
  '<meta name="twitter:card" content="summary_large_image" />' +
  '<meta name="twitter:site" content="@minibazaarapp" />' +
  '<meta name="twitter:title" content="HOME TWITTER TITLE" />' +
  '<meta name="twitter:description" content="HOME TWITTER DESCRIPTION" />' +
  '<meta name="twitter:image" content="https://minibazaar.app/og-image.png" />' +
  '<title>HOME TITLE</title>' +
  '<script type="module" crossorigin src="/assets/index-abc.js"></script>' +
  '<script type="application/ld+json">{"@type":"WebSite"}</script>' +
  '</head><body>' +
  '<div id="root"><main class="seo-static"><h1>HOME BODY</h1></main></div>' +
  '<script id="mb-prerender" type="application/json">{"apps":[]}</script>' +
  '</body></html>';

function shellContext(path, nextResponse, shell = HOME_SHELL) {
  return {
    request: new Request(`https://minibazaar.app${path}`),
    next: async () => nextResponse,
    env: {
      ASSETS: {
        fetch: async () =>
          new Response(shell, {
            status: 200,
            headers: { 'content-type': 'text/html', etag: '"home-etag"' },
          }),
      },
    },
  };
}

function assertNeutralShell(body, path) {
  assert.ok(!/rel=["']canonical["']/.test(body), `${path}: no canonical`);
  assert.ok(!body.includes('hreflang'), `${path}: no hreflang`);
  assert.ok(!body.includes('og:url'), `${path}: no og:url`);
  assert.ok(!body.includes('og:description'), `${path}: no og:description`);
  assert.ok(!body.includes('og:image'), `${path}: no og:image`);
  assert.ok(!body.includes('twitter:description'), `${path}: no twitter:description`);
  assert.ok(!body.includes('twitter:image'), `${path}: no twitter:image`);
  assert.ok(!/name=["']description["']/.test(body), `${path}: no description`);
  assert.equal((body.match(/name="robots"/g) || []).length, 1, `${path}: one robots meta`);
  assert.match(body, /<meta name="robots" content="noindex,nofollow" \/>/, path);
  assert.ok(!body.includes('index,follow'), `${path}: never home index robots`);
  for (const home of ['HOME TITLE', 'HOME DESCRIPTION', 'HOME OG', 'HOME TWITTER', 'HOME BODY', 'mb-prerender', 'application/ld+json']) {
    assert.ok(!body.includes(home), `${path}: ${home} must not ship`);
  }
  // Brand-only social scaffolding survives; verification + the
  // module script are untouched.
  assert.match(body, /property="og:site_name"/, path);
  assert.match(body, /name="twitter:site" content="@minibazaarapp"/, path);
  assert.match(body, /google-site-verification/, path);
  assert.match(body, /type="module"/, path);
  assert.match(body, /aria-busy="true"/, path);
}

for (const [name, mw] of middlewares) {
  test(`${name}: SPA fallback shell claims no home canonical/index`, async () => {
    // The _redirects rewrite answers unknown/new slugs with a 200
    // home shell (not a 404): canonical mismatch must neutralize it.
    const rewrite = () =>
      new Response(HOME_SHELL, {
        status: 200,
        headers: { 'content-type': 'text/html', etag: '"home-etag"' },
      });
    const cases = [
      ['/app/new-slug', 'fa', 'rtl'],
      ['/en/app/new-slug/', 'en', 'ltr'],
      ['/ar/developer/new-dev', 'ar', 'rtl'],
      ['/check/somebot', 'fa', 'rtl'],
      ['/en/check/somebot/', 'en', 'ltr'],
      ['/developer/new-dev/', 'fa', 'rtl'],
    ];
    for (const [path, lang, dir] of cases) {
      const res = await mw.onRequest(shellContext(path, rewrite()));
      assert.equal(res.status, 200, path);
      const body = await res.text();
      assertNeutralShell(body, path);
      assert.match(body, new RegExp(`<html lang="${lang}" dir="${dir}">`), path);
      // No X-Robots-Tag: the client flips the meta to index + self
      // canonical when the slug resolves; a header would block new
      // apps until the next prerender build.
      assert.equal(res.headers.get('x-robots-tag'), null, path);
      assert.match(res.headers.get('cache-control'), /must-revalidate/, path);
      assert.equal(res.headers.get('etag'), null, path);
    }
    // 404 from Pages (no rewrite match) takes the same neutral path.
    const res = await mw.onRequest(
      shellContext('/app/ghost', new Response('404', { status: 404 })),
    );
    assert.equal(res.status, 200);
    assertNeutralShell(await res.text(), '/app/ghost');
  });

  test(`${name}: prerendered app/developer/check shells pass untouched`, async () => {
    for (const path of ['/app/kalameh/', '/en/developer/nima/', '/check/kalamehbot/']) {
      const shell = HOME_SHELL.replace(
        '<link href="https://minibazaar.app/" rel="canonical" />',
        `<link rel="canonical" href="https://minibazaar.app${path}" />`,
      );
      const res = await mw.onRequest(
        shellContext(
          path,
          new Response(shell, {
            status: 200,
            headers: { 'content-type': 'text/html', etag: '"page-etag"' },
          }),
        ),
      );
      assert.equal(res.status, 200, path);
      assert.equal(await res.text(), shell, `${path}: byte-identical pass-through`);
      assert.equal(res.headers.get('etag'), '"page-etag"', path);
    }
    // Bare path whose canonical carries the trailing slash is the
    // same page, not the home fallback.
    const bare = HOME_SHELL.replace(
      '<link href="https://minibazaar.app/" rel="canonical" />',
      '<link rel="canonical" href="https://minibazaar.app/app/kalameh/" />',
    );
    const res = await mw.onRequest(
      shellContext('/app/kalameh', new Response(bare, { status: 200, headers: { 'content-type': 'text/html' } })),
    );
    assert.equal(await res.text(), bare);
  });

  test(`${name}: private shell head is neutralized too`, async () => {
    const res = await mw.onRequest(
      shellContext('/en/signin', new Response(null, { status: 308, headers: { location: '/' } })),
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.match(res.headers.get('cache-control'), /no-store/);
    assertNeutralShell(await res.text(), '/en/signin');
  });
}

test('both badge copies stay identical', () => {
  assert.equal(
    read(join(repoDir, 'functions/badge/[[path]].js')),
    read(join(clientDir, 'functions/badge/[[path]].js')),
  );
});

for (const [name, badge] of badgeFunctions) {
  test(`${name}: badge cache headers by status`, async () => {
    const originalFetch = globalThis.fetch;
    try {
      const cases = [
        [200, 'public, max-age=300, must-revalidate'],
        [404, 'no-store'],
        [500, 'no-store'],
        [302, 'no-store'],
      ];
      for (const [status, cache] of cases) {
        let target = null;
        globalThis.fetch = async (url) => {
          target = url;
          return new Response(status === 200 ? '<svg/>' : 'err', {
            status,
            headers: {
              'content-type': 'image/svg+xml',
              'cache-control': 'public, max-age=9999',
              etag: '"badge-etag"',
            },
          });
        };
        const res = await badge.onRequest({
          request: new Request('https://minibazaar.app/badge/kalameh.svg?lang=en'),
          params: { path: ['kalameh.svg'] },
        });
        assert.equal(res.status, status);
        assert.equal(res.headers.get('cache-control'), cache, `status ${status}`);
        assert.match(target, /\/api\/badge\/kalameh\.svg\?lang=en$/);
      }
      const method = await badge.onRequest({
        request: new Request('https://minibazaar.app/badge/kalameh.svg', { method: 'POST' }),
        params: { path: ['kalameh.svg'] },
      });
      assert.equal(method.status, 405);
      assert.equal(method.headers.get('cache-control'), 'no-store');
      assert.equal(method.headers.get('allow'), 'GET, HEAD');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
}

test('signed-in password rotation sends currentPassword with localized labels', () => {
  const provider = read(join(clientDir, 'src/components/ProviderButtons.tsx'));
  // Only a signed-in account that already has a password rotates;
  // fresh registration and login never collect/send the field.
  assert.match(provider, /const rotatingPassword = Boolean\(user\?\.hasPassword\);/);
  assert.match(provider, /emailMode === 'register' && rotatingPassword/);
  assert.match(provider, /rotatingPassword \? currentPassword : undefined/);
  assert.match(provider, /autoComplete="current-password"/);
  const api = read(join(clientDir, 'src/lib/api.ts'));
  assert.match(api, /currentPassword\?: string/);
  assert.match(api, /\.\.\.\(currentPassword \? \{ currentPassword \} : \{\}\)/);
  for (const key of [
    'account.currentPassword',
    'account.currentPasswordPlaceholder',
    'account.newPassword',
    'account.newPasswordPlaceholder',
    'server.err.current_password_required',
  ]) {
    for (const locale of ['en', 'fa', 'ar']) {
      assert.ok(read(join(clientDir, `src/i18n/${locale}.ts`)).includes(`'${key}':`), `${locale} ${key}`);
    }
    const faRuntime =
      read(join(clientDir, 'src/i18n/fa-core.ts')) + read(join(clientDir, 'src/i18n/fa-rest.ts'));
    assert.ok(faRuntime.includes(`'${key}':`), `fa runtime ${key}`);
  }
});

test('minor audit: trust wording, search skeleton, localized cards, 404/signin', () => {
  const browse = read(join(clientDir, 'src/pages/Browse.tsx'));
  assert.match(browse, /useState\(\(\) => query\.trim\(\)\.length >= 2\)/);
  assert.match(browse, /browse-search-skeleton/);
  assert.match(browse, /!searchPending && !error && visibleApps\.length > 0/);
  assert.match(browse, /displayLocale=\{cardLocale\}/);
  const card = read(join(clientDir, 'src/components/AppCard.tsx'));
  assert.match(card, /displayLocale/);
  const lang = read(join(clientDir, 'src/lib/lang.ts'));
  assert.match(lang, /locale === 'en'\) return app\.nameEn \|\| identifier/);
  assert.match(lang, /editorNoteEn/);
  const prerender = read(join(clientDir, 'scripts/prerender.mjs'));
  assert.match(prerender, /nameEn: app\.nameEn \|\| ''/);
  assert.match(prerender, /shortEn: app\.shortEn/);
  for (const locale of ['en', 'fa', 'ar']) {
    const dict = read(join(clientDir, `src/i18n/${locale}.ts`));
    assert.match(dict, /trust\.checkedCatalog.*(?:not a dated per-app review|نه بازبینی تاریخ‌دار|ليس مراجعة مؤرخة)/);
    assert.match(dict, /trustPanel\.noScanDate.*(?:green check|تیک سبز|العلامة الخضراء)/);
  }
  const app = read(join(clientDir, 'src/App.tsx'));
  assert.match(app, /import \{ NotFoundPage \} from '\.\/pages\/NotFound';/);
  assert.ok(!app.includes("lazy(() => import('./pages/NotFound')"));
  const auth = read(join(clientDir, 'src/lib/auth.tsx'));
  assert.match(auth, /minibazaar-auth-config/);
});

test('audit 16Dec: applang filter, proxy dot-segments, telegram hash strip', () => {
  const browse = read(join(clientDir, 'src/pages/Browse.tsx'));
  assert.match(browse, /searchParams\.get\('applang'\)/);
  assert.ok(!browse.includes("next.set('lang'"));
  for (const f of ['functions/api/[[path]].js','functions/badge/[[path]].js','client/functions/api/[[path]].js','client/functions/badge/[[path]].js']) {
    const src = read(join(repoDir, f.replace('client/','')) === '' ? '' : join(f.startsWith('client/') ? clientDir : repoDir, f.replace('client/','')));
    assert.match(src, /safePath/);
    assert.match(src, /dec === '\.\.'/);
  }
  const badge = read(join(repoDir, 'functions/badge/[[path]].js'));
  assert.match(badge, /lower === 'cookie'/);
  const tg = read(join(clientDir, 'src/lib/telegram.ts'));
  assert.match(tg, /stripLaunchHash/);
  assert.match(tg, /replaceState/);
  const prerender = read(join(clientDir, 'scripts/prerender.mjs'));
  assert.match(prerender, /safeTelegramLink/);
});

test('verifiable trust package: evidence, security.txt and OpenSSF workflow', () => {
  const trust = read(join(clientDir, 'src/pages/Trust.tsx'));
  assert.match(trust, /apps\.microsoft\.com\/detail\/9N6Z2S5SLPS6/);
  assert.match(trust, /api\.scorecard\.dev\/projects\/github\.com\/minibazaar\/persian-miniapp-marketplace\/badge/);
  assert.match(trust, /\/\.well-known\/security\.txt/);
  for (const locale of ['fa', 'en', 'ar']) {
    const dict = read(join(clientDir, `src/i18n/${locale}.ts`));
    for (const key of ['trust.packageTitle', 'trust.microsoftText', 'trust.stripeText', 'trust.auditText', 'trust.reportText']) {
      assert.ok(dict.includes(`'${key}':`), `${locale} ${key}`);
    }
  }
  const securityTxt = read(join(clientDir, 'public/.well-known/security.txt'));
  assert.match(securityTxt, /^Contact: mailto:founder@minibazaar\.app$/m);
  assert.match(securityTxt, /^Canonical: https:\/\/minibazaar\.app\/\.well-known\/security\.txt$/m);
  assert.match(securityTxt, /^Policy: https:\/\/minibazaar\.app\/trust\/#security$/m);
  assert.equal(read(join(clientDir, 'public/security.txt')), securityTxt);
  const workflow = read(join(repoDir, '.github/workflows/scorecard.yml'));
  assert.match(workflow, /ossf\/scorecard-action@[0-9a-f]{40} # v2\.6\.0/);
  assert.match(workflow, /publish_results: true/);
  assert.match(workflow, /persist-credentials: false/);
  assert.ok(!/uses: [^@\n]+@v\d/.test(workflow), 'all Scorecard workflow actions are SHA-pinned');
});
