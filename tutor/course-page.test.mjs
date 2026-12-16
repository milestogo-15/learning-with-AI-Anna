import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const json = id => JSON.parse(page.split(`id="${id}">`)[1].split('</script>')[0]);
const course = json('course-data');
const clips = json('course-audio');
const between = (start, end) => page.slice(page.indexOf(start), page.indexOf(end));
const key = text => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}‌‍]+/gu, ' ').trim();
const { wordIndex } = new Function('course', `${between('const wordKey =', 'let lookupChoices = [];')}; return { wordIndex };`)(course);
const { checkReply } = new Function(`${between('/* reply-check:start */', '/* reply-check:end */')}; return { checkReply };`)();
const replies = course.scenes.flatMap(scene => scene.turns.map((turn, i) => ({ id: `${scene.id}:${i}`, turn })).filter(item => item.turn[0] === 'you'));
const check = (id, heard) => checkReply(heard, replies.find(item => item.id === id).turn[2], id, course.numbers);

test('every dialogue, number and flashcard word has a meaning and example in Word help', () => {
  const texts = [...course.scenes.flatMap(scene => scene.turns.flatMap(turn => [turn[1], turn[2]])),
    ...course.numbers.flatMap(row => [row.kn, row.roman]), ...course.batches.flatMap(batch => batch.cards.flatMap(card => [card.kn, card.roman]))];
  for (const text of texts) {
    if (wordIndex.has(key(text))) continue;
    for (const word of key(text).split(' ')) {
      assert.ok(wordIndex.get(word)?.meaning, `No meaning for ${word} in ${text}`);
      assert.ok(wordIndex.get(word).examples.length, `No example for ${word}`);
    }
  }
  assert.match(wordIndex.get('hattu').meaning, /^10 · ten/);
  assert.match(wordIndex.get('noora').meaning, /hundred/);
});

test('AI Anna has audio for every line he speaks', () => {
  for (const scene of course.scenes) for (const turn of scene.turns) assert.ok(clips[turn[1]], turn[1]);
  assert.ok(clips['ಸರಿ.']);
});

test('model replies pass in Kannada script and Roman spelling', () => {
  for (const { id, turn } of replies) {
    for (const text of [turn[1], turn[2]]) {
      const heard = text.replace(/_+/, /[ಀ-೿]/u.test(text) ? 'ಶ್ರೇಯಾ' : 'Shreya');
      assert.deepEqual(check(id, heard), [], `${id}: ${heard}`);
    }
  }
});

test('loose spelling, swaps and speech variants pass', () => {
  for (const [id, heard] of [['greeting:1', 'nana hesaru Ravi'], ['greeting:3', 'nanu Bengaluru inda bandidene'], ['auto-pickup:2', 'nivu yelliddira'], ['food:1', 'vondu kafi kodi'], ['greeting:3', 'ನಾನು ದೆಹಲಿಯಿಂದ ಬಂದಿದ್ದೇನೆ'],
    ['repeat:1', 'ನನಗೆ ಅರ್ಥ ಆಗಲಿಲ್ಲ'], ['repeat:3', 'swalpa nidhanavagi matadi'], ['grocery:1', '1 ಕಿಲೋ ಈರುಳ್ಳಿ ಕೊಡಿ'], ['grocery:3', 'UPI mulaka hana kodabahuda'],
    ['food:1', 'ondu coffee kodi'], ['food:3', 'niru beku'], ['food:4', 'bill kodi'], ['auto-turns:2', 'mundina tiruvalli balakke tirugi'], ['bus:4', 'thanks']]) {
    assert.deepEqual(check(id, heard), [], `${id}: ${heard}`);
  }
});

test('wrong or incomplete replies name the missing words', () => {
  assert.deepEqual(check('greeting:1', 'nanna hesaru'), ['your name']);
  assert.deepEqual(check('auto-turns:2', 'mundina tiruvalli left tagolli'), ['right']);
  assert.deepEqual(check('auto:4', 'alli nillisi'), ['illi']);
  assert.deepEqual(check('food:3', 'kaaphi beeku'), ['neeru']);
  assert.deepEqual(check('repeat:3', 'nidhaanavaagi maataadi'), ['svalpa']);
  for (const { id, turn } of replies) {
    assert.notDeepEqual(check(id, 'hello'), [], id);
    for (const other of replies) if (other.turn[2] !== turn[2] && !['office:4','bus:4','meet-up:0'].includes(id)) assert.notDeepEqual(check(id, other.turn[2]), [], id + ' accepts ' + other.turn[2]);
  }
});

test('the letter guide covers every vowel and consonant, and flags the ones without a recording', () => {
  const { vowels, consonants } = new Function(`${between('const vowelLetters =', 'function letterCard(')};
    return { vowels: letterRows(vowelLetters), consonants: consonantGroups.flatMap(group => letterRows(group[2])) };`)();
  assert.equal(vowels.length, 15);
  assert.equal(new Set(consonants.map(row => row[0])).size, 34);
  assert.deepEqual(vowels.filter(row => !clips[row[4]]).map(row => row[0]), ['ಋ', 'ಅಃ']);
  assert.deepEqual(consonants.filter(row => !clips[row[3]]).map(row => row[0]), ['ಘ', 'ಙ', 'ಛ', 'ಝ', 'ಞ', 'ಢ']);
  for (const row of consonants) if (row[3]) assert.ok(row[3].includes(row[0]), row[3]);
});

test('AI Anna answers every learner turn with more than a bare “sari”, using recorded audio and known words', () => {
  const { annaLines, sceneLines } = new Function(`${between('const isYours =', 'const currentScene =')}
    ${between('const annaReplies =', 'function annaBubble(')}; return { annaLines, sceneLines };`)();
  for (const scene of course.scenes) {
    assert.equal(sceneLines(scene).filter(line => line[0] === 'you').length, scene.turns.filter(turn => turn[0] === 'you').length);
    scene.turns.forEach((turn, i) => {
      if (turn[0] !== 'you') return;
      const lines = annaLines(scene, i);
      assert.ok(lines.length && lines.some(line => key(line[0]) !== 'ಸರಿ'), `${scene.id}:${i}`);
      for (const [kn, roman, english] of lines) {
        assert.ok(clips[kn], `No audio for ${kn}`);
        assert.ok(english);
        for (const word of `${key(kn)} ${key(roman)}`.split(' ')) assert.ok(wordIndex.get(word)?.meaning, word);
      }
    });
  }
});
