import assert from 'node:assert/strict';
import test from 'node:test';
import api from './api/course.js';
import seed from './course-seed.json' with {type:'json'};
import { deckProgress, gradeCard, reviewCards } from './public/course-state.mjs';

async function call(action, options = {}) {
  const request = { method: options.body ? 'POST' : 'GET', url: options.url || `/api/course?action=${action}`,
    headers: { origin: options.origin, host: 'anna.example' }, body: options.body && { action, ...options.body } };
  const response = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.data = JSON.parse(value); } };
  await api(request,response);
  return response;
}

test('the course returns the ordered 50 phrases, 100 numbers and 250 unique Alar cards', async () => {
  const result = await call('curriculum');
  assert.equal(result.statusCode, 200);
  assert.equal(result.data.phrases.length, 50);
  assert.deepEqual(result.data.phrases.map(row=>row.display_order), Array.from({length:50},(_,i)=>i+1));
  assert.deepEqual(result.data.numbers.map(row=>row.numeral), Array.from({length:100},(_,i)=>i+1));
  assert.equal(result.data.numbers[20].kannada,'ಇಪ್ಪತ್ತೊಂದು');
  assert.equal(result.data.numbers.filter(row=>row.group_id==='compound' && row.supporting.length===2).length,72);
  assert.equal(new Set(result.data.flashcards.map(row=>row.headword)).size,250);
  for(const deck of result.data.decks) assert.equal(result.data.flashcards.filter(row=>row.deck_id===deck.id).length,50);
  for(const word of ['ಏನು','ಎಲ್ಲಿ','ಬರು','ಹೋಗು','ಇಲ್ಲಿ','ಪುಸ್ತಕ']) assert(result.data.flashcards.some(card=>card.headword===word));
});

test('flashcard state resumes with its deck, reveal and review queue intact', () => {
  const initial = deckProgress(seed,'people');
  let state = gradeCard({...initial,revealed:true},true);
  state = gradeCard(state,false);
  assert.deepEqual(deckProgress(seed,'people',JSON.parse(JSON.stringify(state))),state);
  assert.deepEqual(reviewCards(state).order,[initial.order[1]]);
  assert.deepEqual(gradeCard(reviewCards(state),true).review,[]);
  assert.equal(gradeCard(reviewCards(state),true).known.length,2);
});

test('guests can use Sarvam audio while account and private progress routes are unavailable', async t => {
  const config = { SUPABASE_URL:'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY:'test-publishable',
    Sarvam_API:'private-model-key', SARVAM_API_KEY:'private-agent-key', SARVAM_ORG_ID:'org', SARVAM_WORKSPACE_ID:'work', SARVAM_AGENT_ID:'agent' };
  for (const [key,value] of Object.entries(config)) {
    const previous=process.env[key]; process.env[key]=value;
    t.after(()=>{ if(previous===undefined) delete process.env[key]; else process.env[key]=previous; });
  }
  let signed=0;
  let pronounced=0;
  t.mock.method(globalThis,'fetch',async (href,options)=>{
    const url=new URL(href);
    if (url.host === 'example.supabase.co') {
      assert.match(url.pathname, /^\/rest\/v1\/curriculum_/);
      assert.equal(options.headers.apikey,'test-publishable');
      assert.equal(options.headers.Authorization,undefined);
      return Response.json(seed[url.pathname.split('/').at(-1).replace('curriculum_','')]);
    }
    if (url.host === 'api.sarvam.ai') {
      assert.equal(url.pathname,'/text-to-speech');
      assert.equal(options.headers['api-subscription-key'],'private-model-key');
      assert.equal(JSON.parse(options.body).language_code,'kn-IN');
      pronounced++;
      return Response.json({audios:['fixture-audio']});
    }
    assert.equal(url.host,'apps.sarvam.ai');
    assert.equal(url.pathname,'/api/app-runtime/orgs/org/workspaces/work/apps/agent/url');
    assert.equal(url.searchParams.get('interaction_type'),'call');
    assert.equal(url.searchParams.has('attacker'),false);
    assert.equal(options.headers['X-API-Key'],'private-agent-key');
    signed++;
    return Response.json({signed_websocket_url:'wss://voice.example.test/socket',reference_id:'fixture'});
  });
  assert.deepEqual((await call('config')).data, { pronunciationReady:true, voiceMissing:[] });
  for (const action of ['session', 'progress']) assert.equal((await call(action)).statusCode,404);
  for (const action of ['sign-in', 'sign-up', 'sign-out', 'progress']) assert.equal((await call(action,{body:{}})).statusCode,404);
  const practice = { module:'phrases', contentId:'phrase-31' };
  assert.equal((await call('pronounce',{origin:'https://unrelated.example',body:practice})).statusCode,403);
  assert.deepEqual((await call('pronounce',{body:practice})).data, { audio:'fixture-audio' });
  assert.equal(pronounced,1);
  const voice=await call('voice-session',{body:practice});
  assert.equal(voice.statusCode,200);
  assert.equal(voice.data.agent_variables.content_id,'phrase-31');
  assert.match(voice.data.agent_variables.practice_context,/ನೀರು ಬೇಕು/);
  assert.match(voice.data.user_identifier,/^[\da-f-]{36}$/);
  assert.doesNotMatch(JSON.stringify(voice.data),/private-(agent|model)-key/);
  assert.equal((await call('',{url:'/api/sarvam/orgs/org/workspaces/work/apps/another/url'})).statusCode,404);
  assert.equal((await call('',{url:'/api/sarvam/orgs/org/workspaces/work/apps/agent/url?attacker=true'})).statusCode,200);
  assert.equal(signed,1);
});