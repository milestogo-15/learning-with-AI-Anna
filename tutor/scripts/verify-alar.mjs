import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { candidates } from './vocabulary.mjs';

const [corpusPath, searchPath, mode] = process.argv.slice(2);
if (!corpusPath || !searchPath || (mode && mode !== '--write')) {
  throw new Error('Usage: node scripts/verify-alar.mjs <alar.sqlite3> <alar_search.sqlite3> [--write]');
}

const target = new URL('../public/vocabulary.json', import.meta.url);
const corpus = new DatabaseSync(corpusPath, { readOnly: true });
const search = new DatabaseSync(searchPath, { readOnly: true });
const source = corpus.prepare('SELECT name, author, repository, commit_sha, yaml_sha256, license, license_uri FROM source').get();
const lookup = corpus.prepare(`SELECT e.id, e.phone, d.ordinal, d.source_id, d.gloss, d.pos
  FROM entry AS e JOIN definition AS d ON d.entry_id=e.id
  WHERE e.word=? ORDER BY e.id, d.ordinal`);
const roman = search.prepare('SELECT roman FROM roman_display WHERE entry_id=?');
const used = new Set();

function matchScore(gloss, expected) {
  const clean = gloss.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (gloss.trim().startsWith('=')) return 0;
  if (clean === expected) return 30;
  const pattern = new RegExp(`\\b${expected}\\b`);
  if (!pattern.test(clean)) return 0;
  const ownGloss = new RegExp(`(?:^|[;,])\\s*(?:to )?${expected}[.!]?\\s*$`, 'i').test(gloss);
  return 10 + Number(ownGloss) * 7 + Number(clean.endsWith(expected)) * 4;
}

const batches = Object.entries(candidates).map(([id, candidateText]) => {
  const words = [];
  for (const line of candidateText.split('\n')) {
    const [headword, senses] = line.split('|');
    if (used.has(headword)) continue;
    const possible = lookup.all(headword).flatMap(record => senses.split(';').map(sense => ({
      record, sense, score: matchScore(record.gloss, sense.toLowerCase()),
    }))).filter(match => match.score > 0).sort((a, b) => b.score - a.score || a.record.ordinal - b.record.ordinal);
    const hit = possible[0];
    if (!hit) continue;
    const { record, sense } = hit;
    words.push({
      id: record.id, headword, phone: record.phone, roman: roman.get(record.id)?.roman ?? record.phone,
      meaning: sense, definitionId: record.source_id, ordinal: record.ordinal, pos: record.pos,
    });
    used.add(headword);
    if (words.length === 25) break;
  }
  console.log(`${id}: ${words.length} entries${words.length < 25 ? ` (${words.map(word => word.headword).join(', ')})` : ''}`);
  return { id, words };
});

const output = JSON.stringify({ source, batches }, null, 2) + '\n';
if (batches.some(batch => batch.words.length !== 25)) throw new Error('Every batch requires 25 matched entries');
if (mode === '--write') writeFileSync(target, output);
else if (readFileSync(target, 'utf8').replace(/\r\n/g,'\n') !== output) throw new Error('Vocabulary does not match the audited corpus');
console.log(`Verified ${used.size} distinct headwords against Alar ${source.commit_sha}`);
