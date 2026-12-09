// Verifies the fa/ar dictionaries have identical key sets and no empty
// values. Parses the TS sources directly (they are plain object literals).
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

const fa = parseDict('fa.ts');
const ar = parseDict('ar.ts');

let failed = false;
for (const key of fa.keys()) {
  if (!ar.has(key)) {
    console.error(`missing in ar: ${key}`);
    failed = true;
  }
}
for (const key of ar.keys()) {
  if (!fa.has(key)) {
    console.error(`missing in fa: ${key}`);
    failed = true;
  }
}
for (const [name, dict] of [['fa', fa], ['ar', ar]]) {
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
console.log(`i18n check passed: ${fa.size} keys in fa and ar, identical sets, no empty values.`);
