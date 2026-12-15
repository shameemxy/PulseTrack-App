// Validates the offline Survival corpus and spot-checks retrieval (Node >= 22.6 strips TS types):
//   node scripts/validate-protocols.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createSurvivalSearch, normalizeQuery } from '../src/services/survivalSearch.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const protocols = JSON.parse(readFileSync(`${root}src/data/survivalProtocols.json`, 'utf8'));
const synonyms = JSON.parse(readFileSync(`${root}src/data/survivalSynonyms.json`, 'utf8'));

const CATEGORIES = new Set([
  'trauma', 'medical', 'bites', 'earthquake', 'flood', 'fire', 'collapse', 'weather', 'hostile', 'safety', 'general',
]);
const STRING_ARRAYS = ['criticalSteps', 'dos', 'donts', 'tags', 'synonyms', 'hindiKannadaTerms'];
const errors = [];
const err = (msg) => errors.push(msg);

// ---------- schema ----------
if (!Array.isArray(protocols)) err('survivalProtocols.json must be an array');
if (protocols.length < 45 || protocols.length > 60) err(`expected 45-60 protocols, found ${protocols.length}`);

const ids = new Set();
for (const [i, p] of protocols.entries()) {
  const where = `#${i} (${p?.id ?? 'no id'})`;
  if (typeof p.id !== 'string' || !/^proto-[a-z0-9-]+$/.test(p.id)) err(`${where}: id must match proto-[a-z0-9-]+`);
  if (ids.has(p.id)) err(`${where}: duplicate id`);
  ids.add(p.id);
  if (!CATEGORIES.has(p.category)) err(`${where}: unknown category "${p.category}"`);
  for (const k of ['title', 'summary', 'source']) {
    if (typeof p[k] !== 'string' || p[k].trim().length < 3) err(`${where}: ${k} missing`);
  }
  if (!/^\d{4}-\d{2}$/.test(p.verified ?? '')) err(`${where}: verified must be YYYY-MM`);
  if (!/^(?:\d{3,6}|1800\d{6,7})$/.test(p.helpline ?? '')) err(`${where}: helpline must be an Indian tel number`);
  for (const k of STRING_ARRAYS) {
    if (!Array.isArray(p[k]) || p[k].some((s) => typeof s !== 'string' || !s.trim())) err(`${where}: ${k} must be string[]`);
  }
  if ((p.criticalSteps?.length ?? 0) < 3 || p.criticalSteps.length > 6) err(`${where}: needs 3-6 criticalSteps`);
  if ((p.synonyms?.length ?? 0) < 2) err(`${where}: needs at least 2 synonyms`);
  if ((p.hindiKannadaTerms?.length ?? 0) < 2) err(`${where}: needs at least 2 hindiKannadaTerms`);
  if (/Source:/i.test(p.summary)) err(`${where}: move the source into the "source" field`);
}

if (!Array.isArray(synonyms.groups) || synonyms.groups.some((g) => !Array.isArray(g) || g.length < 2)) {
  err('survivalSynonyms.json: groups must be arrays of 2+ terms');
}
for (const pin of synonyms.emergencyPins ?? []) {
  if (!ids.has(pin.protocolId)) err(`emergencyPins: unknown protocolId ${pin.protocolId}`);
}

// ---------- retrieval spot-checks ----------
const { search } = createSurvivalSearch(protocols, synonyms);
const cases = [
  ['dog bit my son', 'proto-dog-bite'],
  ['my friend was bitten by a dog what do I do', 'proto-dog-bite'],
  ['khoon beh raha hai', 'proto-bleeding'],
  ['fits', 'proto-seizure'],
  ['he is not breathing', 'proto-cpr'],
  ['saanp ne kaata', 'proto-snakebite'],
  ['ನಾಯಿ ಕಚ್ಚಿದೆ', 'proto-dog-bite'],
  ['what to do in a cyclone in Odisha', 'proto-cyclone'],
  ['UPI fraud money gone', 'proto-cyber-fraud'],
  ['chest pain sweating', 'proto-heart-attack'],
  ['baby choking on milk', 'proto-choking-infant'],
  ['bichhu', 'proto-scorpion'],
];
let passed = 0;
for (const [q, expected] of cases) {
  const r = search(q);
  const top3 = r.protocols.slice(0, 3).map((p) => p.id);
  if (top3.includes(expected) && !r.isClosest) {
    passed += 1;
    console.log(`  ok   "${q}" -> ${top3[0]}`);
  } else {
    err(`retrieval: "${q}" expected ${expected} in top 3, got [${top3.join(', ')}]${r.isClosest ? ' (closest)' : ''}`);
  }
}
const gibberish = search('qwxz plorf');
if (gibberish.protocols.length === 0) err('retrieval: empty list returned for an unmatched query');
else console.log(`  ok   unmatched query -> ${gibberish.protocols.length} closest matches (isClosest=${gibberish.isClosest})`);
if (normalizeQuery('  Khoon!! BEH  ') !== 'khoon beh') err('normalizeQuery failed');

console.log(`\n${protocols.length} protocols · ${synonyms.groups.length} synonym groups · ${passed}/${cases.length} retrieval checks`);
if (errors.length) {
  console.error(`\n${errors.length} problem(s):\n - ${errors.join('\n - ')}`);
  process.exit(1);
}
console.log('protocols valid');
