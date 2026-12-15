// Extracts the critical (above-the-fold) CSS subset from
// src/styles.css into src/critical.css. The Vite plugin in
// vite.config.ts inlines it into every shell and loads the full
// stylesheet asynchronously, so first paint never waits on the
// whole CSS bundle.
//
// A rule is critical when its selector mentions a class used by the
// first-paint components (shell, header/footer, home hero + first
// sections, app-detail hero, charts head) or is a base element /
// :root / @font-face rule. @media blocks are kept when any inner
// rule is critical; @keyframes are kept when referenced by a
// critical rule. Run after editing styles.css:
//
//   node scripts/extract-critical.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, '..', 'src');

// Files whose markup can appear in the first viewport.
// [file, maxLines] — AppDetail only contributes its hero/gallery
// head; reviews, forms and lightbox styles load with the full sheet.
const FIRST_PAINT_FILES = [
  ['App.tsx', Infinity],
  ['components/Header.tsx', Infinity],
  ['components/HamburgerMenu.tsx', Infinity],
  ['components/AccountMenu.tsx', Infinity],
  ['components/Footer.tsx', Infinity],
  ['components/States.tsx', Infinity],
  ['components/AppCard.tsx', Infinity],
  ['components/AppRow.tsx', Infinity],
  ['components/Logo.tsx', Infinity],
  ['components/WishlistButton.tsx', Infinity],
  ['components/SocialLinks.tsx', Infinity],
  ['pages/Home.tsx', Infinity],
  ['components/HeroScamCheck.tsx', Infinity],
  ['pages/AppDetail.tsx', 620],
  ['pages/Charts.tsx', Infinity],
  ['pages/Browse.tsx', Infinity],
];

function collectClasses(files) {
  const classes = new Set();
  for (const [file, maxLines] of files) {
    const source = readFileSync(join(srcDir, file), 'utf8').split('\n').slice(0, maxLines).join('\n');
    for (const match of source.matchAll(/className=(?:"([^"]+)"|\{`([^`]+)`\}|\{'([^']+)'\})/g)) {
      const raw = match[1] ?? match[2] ?? match[3] ?? '';
      for (const cls of raw.split(/\s+/)) {
        const clean = cls.replace(/\$\{[^}]*\}/g, '').trim();
        if (/^[a-zA-Z][\w-]*$/.test(clean)) classes.add(clean);
      }
    }
    for (const match of source.matchAll(/`([a-zA-Z][\w-]*-)\$\{/g)) {
      classes.add(match[1]);
    }
    // Quoted class strings inside className={...} expressions
    // (ternaries etc.), e.g. {compact ? 'badge compact' : 'badge'}.
    // The [^}]* scan stops at the first closing brace, which misses
    // function classNames — NavLink's
    // className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
    // lost .nav-link entirely, so header links painted with zero
    // padding/gap until the full sheet arrived. Also scan every
    // quoted string that is purely class-shaped (message keys carry
    // dots, routes carry slashes, so both are excluded by shape).
    for (const match of source.matchAll(/className=\{([^}]*)\}/g)) {
      for (const q of match[1].matchAll(/'([^']+)'|"([^"]+)"/g)) {
        const raw = q[1] ?? q[2] ?? '';
        for (const cls of raw.split(/\s+/)) {
          if (/^[a-zA-Z][\w-]*$/.test(cls)) classes.add(cls);
        }
      }
    }
    // Windowed scan after each className={ : catches nested-brace
    // function classNames without collecting every quoted word in
    // the file (that ballooned the critical sheets ~2x).
    for (const match of source.matchAll(/className=\{/g)) {
      const window = source.slice(match.index, match.index + 240);
      for (const q of window.matchAll(/'([a-zA-Z][\w-]*(?: [a-zA-Z][\w-]*)*)'|"([a-zA-Z][\w-]*(?: [a-zA-Z][\w-]*)*)"/g)) {
        const raw = q[1] ?? q[2] ?? '';
        for (const cls of raw.split(/\s+/)) classes.add(cls);
      }
    }
  }
  return classes;
}

const BASE_FILES = FIRST_PAINT_FILES.filter(([f]) => !f.startsWith('pages/'));
// Sign-in/account are deep-linkable first paints too (middleware
// serves them the generic shell): without their styles in the base
// critical sheet the form rendered tiny/side-by-side until the full
// stylesheet landed. They ride in the base group (the group those
// shells get) rather than every group.
const ACCOUNT_FILES = [
  ['pages/SignIn.tsx', Infinity],
  ['components/ProviderButtons.tsx', Infinity],
  ['pages/Account.tsx', Infinity],
];
const GROUPS = {
  base: [...BASE_FILES, ...ACCOUNT_FILES],
  home: [...BASE_FILES, ['pages/Home.tsx', Infinity]],
  app: [...BASE_FILES, ['pages/AppDetail.tsx', 620], ['components/DataSafety.tsx', Infinity]],
  list: [
    ...BASE_FILES,
    ['pages/Browse.tsx', Infinity],
    ['pages/Charts.tsx', Infinity],
    ['pages/Trust.tsx', Infinity],
    ['pages/CheckResult.tsx', Infinity],
    ['pages/Developer.tsx', Infinity],
    ['pages/Developers.tsx', Infinity],
    ['pages/Wishlist.tsx', Infinity],
    ['pages/ScamCheck.tsx', Infinity],
  ],
};
const groupClasses = Object.fromEntries(
  Object.entries(GROUPS).map(([name, files]) => [name, collectClasses(files)]),
);
const criticalClasses = collectClasses([...FIRST_PAINT_FILES, ...ACCOUNT_FILES]);

const css = readFileSync(join(srcDir, 'styles.css'), 'utf8');

/** Split a stylesheet into top-level rules (selector + block). */
function splitRules(source) {
  const rules = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    // skip whitespace/comments
    while (i < n && /\s/.test(source[i])) i++;
    if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i);
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (i >= n) break;
    const start = i;
    let depth = 0;
    while (i < n) {
      const ch = source[i];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      } else if (ch === ';' && depth === 0) {
        i++;
        break;
      }
      i++;
    }
    rules.push(source.slice(start, i).trim());
  }
  return rules.filter(Boolean);
}

function selectorOf(rule) {
  const brace = rule.indexOf('{');
  return brace === -1 ? rule : rule.slice(0, brace).trim();
}

function isCriticalSelector(selector, classes = criticalClasses) {
  if (selector.startsWith('@font-face')) return true;
  if (/^(:root|\*|html|body|a|button|input|select|textarea|img|h1|h2|h3|p|ul|ol|li|main|header|footer|section|form|label|strong|small|span|div)([.:#\s,>+~[]|$)/.test(selector)) {
    return true;
  }
  for (const cls of classes) {
    if (selector.includes(`.${cls}`)) return true;
  }
  return false;
}

const rules = splitRules(css);

function extractFor(classes) {
  const kept = [];
  const keyframeNames = new Set();
  for (const rule of rules) {
    const selector = selectorOf(rule);
    if (selector.startsWith('@media') || selector.startsWith('@supports')) {
      const innerStart = rule.indexOf('{');
      const inner = rule.slice(innerStart + 1, rule.lastIndexOf('}'));
      const innerKept = splitRules(inner).filter((r) => isCriticalSelector(selectorOf(r), classes));
      if (innerKept.length) {
        kept.push(`${selector} {\n${innerKept.join('\n')}\n}`);
      }
      continue;
    }
    if (selector.startsWith('@keyframes')) continue;
    if (selector.startsWith('@')) continue;
    if (isCriticalSelector(selector, classes)) {
      kept.push(rule);
      for (const m of rule.matchAll(/animation(?:-name)?:\s*([a-zA-Z][\w-]*)/g)) {
        keyframeNames.add(m[1]);
      }
    }
  }
  for (const rule of rules) {
    const selector = selectorOf(rule);
    if (selector.startsWith('@keyframes')) {
      const name = selector.replace('@keyframes', '').trim();
      if (keyframeNames.has(name)) kept.push(rule);
    }
  }
  return kept;
}

function minifyCssText(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,>])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

const kept = extractFor(criticalClasses);
const out = `/* GENERATED by scripts/extract-critical.mjs from styles.css — do not edit by hand. */\n${kept.join('\n')}\n`;
writeFileSync(join(srcDir, 'critical.css'), out);
console.log(
  `critical CSS: ${kept.length} rules, ${(out.length / 1024).toFixed(1)}KiB (from ${(css.length / 1024).toFixed(1)}KiB, ${criticalClasses.size} first-paint classes).`,
);
// Per-route-group sheets (minified) that prerender.mjs swaps into
// each shell, so a page only inlines the CSS its first paint uses.
for (const [name, classes] of Object.entries(groupClasses)) {
  const groupOut = minifyCssText(extractFor(classes).join('\n'));
  writeFileSync(join(srcDir, `critical-${name}.css`), groupOut);
  console.log(`  critical-${name}.css: ${(groupOut.length / 1024).toFixed(1)}KiB`);
}
