// Verifies the fa/ar/en dictionaries have identical key sets and no
// empty values. Parses the TS sources directly (they are plain object
// literals).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const i18nDir = join(here, '..', 'src', 'i18n');

function parseDict(file) {
  const source = readFileSync(join(i18nDir, file), 'utf8');
  const entries = new Map();
  const pattern = /'((?:[^'\\]|\\.)*)':\s*'((?:[^'\\]|\\.)*)'/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    entries.set(match[1], match[2]);
  }
  return entries;
}

const dicts = [
  ['fa', parseDict('fa.ts')],
  ['ar', parseDict('ar.ts')],
  ['en', parseDict('en.ts')],
];
const fa = dicts[0][1];

let failed = false;
for (const [name, dict] of dicts.slice(1)) {
  for (const key of fa.keys()) {
    if (!dict.has(key)) {
      console.error(`missing in ${name}: ${key}`);
      failed = true;
    }
  }
  for (const key of dict.keys()) {
    if (!fa.has(key)) {
      console.error(`missing in fa (extra in ${name}): ${key}`);
      failed = true;
    }
  }
}
for (const [name, dict] of dicts) {
  for (const [key, value] of dict) {
    if (!value.trim()) {
      console.error(`empty value in ${name}: ${key}`);
      failed = true;
    }
  }
}

if (failed) {
  process.exit(1);
}
console.log(`i18n check passed: ${fa.size} keys in fa, ar and en, identical sets, no empty values.`);
