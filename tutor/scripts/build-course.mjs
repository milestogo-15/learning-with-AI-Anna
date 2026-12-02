import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, readFileSync } from 'node:fs';
import { phrases, lessonTitles } from './phrases.mjs';
import { decks, examples } from './decks.mjs';
import { additionalExamples } from './examples.mjs';
import { candidates } from './vocabulary.mjs';

const [corpusPath, indexPath, mode] = process.argv.slice(2);
if (!corpusPath || !indexPath || !['--write', undefined].includes(mode)) throw Error('Usage: node scripts/build-course.mjs <alar.sqlite3> <alar_search.sqlite3> [--write]');
const output = new URL('../course-seed.json', import.meta.url);
const corpus = new DatabaseSync(corpusPath, { readOnly: true });
const index = new DatabaseSync(indexPath, { readOnly: true });
const source = corpus.prepare('SELECT name,author,repository,commit_sha,yaml_sha256,license,license_uri FROM source').get();
const entries = corpus.prepare('SELECT e.id,e.word,e.phone,d.ordinal,d.source_id,d.gloss,d.pos FROM entry e JOIN definition d ON d.entry_id=e.id WHERE e.word=? ORDER BY e.id,d.ordinal');
const roman = index.prepare('SELECT roman FROM roman_display WHERE entry_id=?');

const readingOverrides = {
  ಎಲ್ಲಿ: [27489, 'in or at what place'], ಇಲ್ಲಿ: [20714, 'this place or point'], ನೀವು: [91027, 'the persons to whom'],
  ನಾನು: [86927, 'the person speaking or writing'], ಬೇಕು: [112299, 'wish, requirement'], ಪುಸ್ತಕ: [100917, 'a number of sheets'],
  ನೀರು: [90624, 'colourless, tasteless'], ಖಾರ: [null, 'pungent'], ಸರಿ: [null, 'correct'], ಸಿಗು: [null, 'obtain'],
};
const tidy = text => text.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const link = word => `https://alar.ink/dictionary/kannada/english/${encodeURIComponent(word)}`;

function evidence(headword, meaning, useDirect = false) {
  if (!headword) return null;
  const rows = entries.all(headword).filter(row => !row.gloss.trim().startsWith('='));
  const override = readingOverrides[headword];
  const reviewed = override && rows.find(row => (!override[0] || row.id === override[0]) && row.gloss.toLowerCase().includes(override[1]));
  const senses = meaning.toLowerCase().split(';').map(tidy).filter(Boolean);
  const matches = rows.map(row => {
    const text = tidy(row.gloss);
    const score = Math.max(0, ...senses.map(sense => {
      if (text === sense) return 30;
      if (new RegExp(`(?:^|[;,])\\s*(?:to )?${sense}[.!]?\\s*$`, 'i').test(row.gloss)) return 24;
      if (` ${text} `.includes(` ${sense} `)) return text.endsWith(sense) ? 19 : 12;
      return 0;
    }));
    return { row, score };
  }).filter(match => match.score > 0).sort((a, b) => b.score - a.score || a.row.ordinal - b.row.ordinal);
  const best = reviewed ?? matches[0]?.row ?? (useDirect && new Set(rows.map(row => row.id)).size === 1 ? rows[0] : null);
  if (!best) return null;
  return { headword, entryId: best.id, definitionId: best.source_id, ordinal: best.ordinal, link: link(headword),
    phone: best.phone, roman: roman.get(best.id)?.roman ?? best.phone, partOfSpeech: best.pos };
}

const phraseRows = phrases.split('\n').map((line, index) => {
  const [kannada, roman, english, usage, breakdown] = line.split('|');
  return { id: `phrase-${String(index + 1).padStart(2, '0')}`, lesson: Math.floor(index / 5) + 1, display_order: index + 1,
    kannada, roman, english, usage, review_status: 'instructor_review_pending',
    breakdown: breakdown.split(',').map(word => {
      const separator = word.indexOf(':');
      const [form, headword = form] = word.slice(0, separator).split('>');
      const meaning = word.slice(separator + 1);
      const short = meaning.split(/[;(?]/)[0].trim();
      const ref = evidence(headword, `${short};${short.replace(/^(?:please |it |to |will you |you have |am |my )/,'')}`, true);
      return { form, headword: ref?.headword ?? (headword || null), meaning, alar: ref,
        glossSource: ref ? 'Alar headword with a course-specific explanation' : 'Supplied course phrase and AI Anna draft usage notes',
        reviewStatus: 'instructor_review_pending' };
    }) };
});

const basic = [null, ['ಒಂದು','ondu','one'], ['ಎರಡು','eraḍu','two'], ['ಮೂರು','mūru','three'], ['ನಾಲ್ಕು','nālku','four'], ['ಐದು','aidu','five'], ['ಆರು','āru','six'], ['ಏಳು','ēḷu','seven'], ['ಎಂಟು','eṇṭu','eight'], ['ಒಂಬತ್ತು','ombattu','nine'], ['ಹತ್ತು','hattu','ten'], ['ಹನ್ನೊಂದು','hannondu','eleven'], ['ಹನ್ನೆರಡು','hanneraḍu','twelve'], ['ಹದಿಮೂರು','hadimūru','thirteen'], ['ಹದಿನಾಲ್ಕು','hadinālku','fourteen','ಹದಿನಾಕು'], ['ಹದಿನೈದು','hadinaidu','fifteen'], ['ಹದಿನಾರು','hadināru','sixteen'], ['ಹದಿನೇಳು','hadinēḷu','seventeen'], ['ಹದಿನೆಂಟು','hadineṇṭu','eighteen'], ['ಹತ್ತೊಂಬತ್ತು','hattombattu','nineteen']];
const tens = [null, null, ['ಇಪ್ಪತ್ತು','ippattu','twenty'], ['ಮೂವತ್ತು','mūvattu','thirty'], ['ನಲವತ್ತು','nalavattu','forty'], ['ಐವತ್ತು','aivattu','fifty'], ['ಅರವತ್ತು','aravattu','sixty'], ['ಎಪ್ಪತ್ತು','eppattu','seventy'], ['ಎಂಬತ್ತು','embattu','eighty'], ['ತೊಂಬತ್ತು','tombattu','ninety']];
const joins = [null, ['್ತೊಂದು','ttondu'], ['್ತೆರಡು','tteraḍu'], ['್ತಮೂರು','ttamūru'], ['್ತನಾಲ್ಕು','ttanālku'], ['್ತೈದು','ttaidu'], ['್ತಾರು','ttāru'], ['್ತೇಳು','ttēḷu'], ['್ತೆಂಟು','tteṇṭu'], ['್ತೊಂಬತ್ತು','ttombattu']];
const reference = value => evidence(value[3] ?? value[0], value[2], true);
const numberRows = Array.from({ length: 100 }, (_, offset) => {
  const numeral = offset + 1;
  const decade = Math.floor(numeral / 10);
  const unit = numeral % 10;
  const dictionary = numeral === 100 ? ['ನೂರು','nūru','hundred'] : numeral < 20 ? basic[numeral] : unit === 0 ? tens[decade] : null;
  const [kannada, roman] = dictionary ?? [tens[decade][0].replace(/ತ್ತು$/u,'ತ') + joins[unit][0], tens[decade][1].slice(0, -3) + joins[unit][1]];
  const ref = dictionary ? reference(dictionary) : evidence(kannada, `${tens[decade][2]} ${basic[unit][2]}`);
  return { id: `number-${String(numeral).padStart(3,'0')}`, numeral, kannada, roman, alar: ref,
    group_id: numeral <= 10 ? 'one-ten' : numeral < 20 ? 'teens' : unit === 0 ? 'tens' : 'compound',
    supporting: dictionary ? [] : [reference(tens[decade]), reference(basic[unit])].filter(Boolean),
    review_status: 'instructor_review_pending' };
});

const used = new Set();
const allExamples = { ...Object.fromEntries(additionalExamples.split('\n').map(line => {
  const [headword, kannada, english] = line.split('|');
  return [headword, [kannada, english]];
})), ...examples };
const deckRows = [];
const flashcards = decks.flatMap(([id, title, groups, draft], index) => {
  deckRows.push({ id, display_order: index + 1, title });
  const prior = groups.split(' ').flatMap(group => candidates[group].split('\n'));
  const backfill = Object.values(candidates).flatMap(group => group.split('\n'));
  const words = [];
  for (const line of [...draft.split(','), ...prior, ...backfill]) {
    const [headword, cue] = line.split('|');
    if (!cue || used.has(headword)) continue;
    const ref = evidence(headword, cue);
    if (!ref) continue;
    const english = cue.split(';')[0];
    const authored = allExamples[headword];
    if (!authored) throw Error(`Add a usage example for ${headword}`);
    const [kannada, translation] = authored;
    words.push({ id: `word-${ref.entryId}`, deck_id: id, display_order: words.length + 1, headword, roman: ref.roman,
      english, alar: ref, example: { kannada, english: translation }, review_status: 'instructor_review_pending' });
    used.add(headword);
    if (words.length === 50) break;
  }
  if (words.length !== 50) throw Error(`${id} only contains ${words.length} unique Alar words`);
  return words;
});

const course = { source, lessons: lessonTitles, phrases: phraseRows, numbers: numberRows, decks: deckRows, flashcards };
const text = JSON.stringify(course) + '\n';
if (mode === '--write') writeFileSync(output, text);
else if (readFileSync(output,'utf8').trim() !== text.trim()) throw Error('Course seed differs from verified content');
console.log(JSON.stringify({ phrases: phraseRows.length, AlarPhraseNotes: phraseRows.flatMap(p=>p.breakdown).filter(w=>w.alar).length,
  phraseNotes: phraseRows.flatMap(p=>p.breakdown).length, numbers: numberRows.length, standaloneNumbers: numberRows.filter(n=>n.alar).length,
  compounds: numberRows.filter(n=>n.group_id==='compound').length, flashcards: used.size,
  deckCounts: Object.fromEntries(deckRows.map(d=>[d.id,flashcards.filter(card=>card.deck_id===d.id).length])) }));
