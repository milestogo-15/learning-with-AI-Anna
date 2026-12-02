import test from 'node:test';
import assert from 'node:assert/strict';
import handler from './api/tutor.js';
import vocabulary from './public/vocabulary.json' with { type: 'json' };
import { lessons } from './public/lessons.mjs';
import { matches, nextTurn, updateWord } from './public/practice.mjs';

async function call(body, accessCode) {
  const request = { method: body ? 'POST' : 'GET', headers: { 'x-tutor-code': accessCode }, body };
  const response = { statusCode: 0, setHeader() {}, end(value) { this.body = JSON.parse(value); } };
  await handler(request, response);
  return response;
}

test('all 250 exercise words and each role-play anchor have Alar IDs', () => {
  assert.equal(vocabulary.batches.length, 10);
  const words = vocabulary.batches.flatMap(batch => batch.words);
  assert.equal(new Set(words.map(word => word.id)).size, 250);
  assert.equal(new Set(words.map(word => word.headword)).size, 250);
  for (const batch of vocabulary.batches) {
    assert.equal(batch.words.length, 25);
    assert(batch.words.every(word => Number.isSafeInteger(word.id) && Number.isSafeInteger(word.definitionId) && word.ordinal > 0));
    for (const drill of lessons[batch.id].drills) assert(batch.words.some(word => word.headword === drill.word));
  }
});

test('Kannada and Roman answers progress, misses restore hints, and review intervals adapt', () => {
  const drills = lessons.food.drills;
  assert(matches('  ನೀರು ಕೊಡಿ! ', [drills[0].kannada]));
  assert.deepEqual(nextTurn(drills, 0, 0, 'neeru kodi'), { accurate: true, index: 1, level: 1, complete: false });
  assert.deepEqual(nextTurn(drills, 0, 2, 'hello'), { accurate: false, index: 0, level: 1, complete: false });
  assert.equal(nextTurn(drills, drills.length - 1, 2, drills.at(-1).kannada).complete, true);
  const progress = updateWord({}, 90624, true, 0);
  assert.equal(progress[90624].due, 86_400_000);
  assert.equal(updateWord(progress, 90624, false, 8)[90624].due, 8);
});

test('the API verifies live Alar evidence and sends the intended Sarvam payloads', async t => {
  const previousKey = process.env.SARVAM_API_KEY;
  const previousCode = process.env.TUTOR_ACCESS_CODE;
  process.env.SARVAM_API_KEY = 'test-key';
  process.env.TUTOR_ACCESS_CODE = 'test-access';
  t.after(() => {
    if (previousKey === undefined) delete process.env.SARVAM_API_KEY; else process.env.SARVAM_API_KEY = previousKey;
    if (previousCode === undefined) delete process.env.TUTOR_ACCESS_CODE; else process.env.TUTOR_ACCESS_CODE = previousCode;
  });
  const word = vocabulary.batches.find(batch => batch.id === 'food').words.find(item => item.id === 90624);
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    seen.push(path);
    if (path === '/api/v1/dictionary/words/90624') return Response.json({ entry_id: word.id, headword: word.headword,
      definitions: [{ ordinal: word.ordinal, definition_id: word.definitionId, text: 'Alar source definition' }] });
    assert.equal(options.headers['api-subscription-key'], 'test-key');
    if (path === '/v1/chat/completions') {
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'sarvam-105b-conversations');
      assert.equal(JSON.parse(body.messages[1].content).alar.definition, 'Alar source definition');
      return Response.json({ choices: [{ message: { content: JSON.stringify({ accurate: true, feedback: 'Good request.', partnerKannada: 'ತಗೊಳ್ಳಿ.', partnerEnglish: 'Here you go.' }) } }] });
    }
    if (path === '/text-to-speech') {
      const body = JSON.parse(options.body);
      assert.equal(body.language_code, 'kn-IN');
      assert.equal(body.text, word.headword);
      return Response.json({ audios: ['YWJj'] });
    }
    assert.equal(path, '/speech-to-text');
    assert.equal(options.body.get('language_code'), 'kn-IN');
    assert.equal(options.body.get('model'), 'saaras:v3');
    assert.equal(options.body.get('file').name, 'practice.webm');
    return Response.json({ transcript: 'ನೀರು.' });
  });
  assert.equal((await call({ action: 'speak', text: word.headword })).statusCode, 403);
  assert.equal(seen.length, 0);
  assert.equal((await call({ action: 'entry', id: word.id })).body.definition, 'Alar source definition');
  assert.equal((await call({ action: 'chat', topic: 'food', index: 0, level: 0, answer: 'neeru kodi' })).body.mode, 'guided');
  const ai = await call({ action: 'chat', topic: 'food', index: 0, level: 0, answer: 'nanage neeru beku' }, 'test-access');
  assert.equal(ai.body.mode, 'ai');
  assert.equal(ai.body.index, 1);
  assert.equal(ai.body.partnerEnglish, 'Here you go.');
  assert.equal((await call({ action: 'speak', text: word.headword }, 'test-access')).body.type, 'audio/mpeg');
  assert.equal((await call({ action: 'transcribe', audio: 'YWJj', type: 'audio/webm', target: word.headword }, 'test-access')).body.matchesTarget, true);
});
