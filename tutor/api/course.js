import { randomUUID } from 'node:crypto';
import coursePreview from '../course-seed.json' with { type: 'json' };

const voiceNames = ['SARVAM_API_KEY', 'SARVAM_ORG_ID', 'SARVAM_WORKSPACE_ID', 'SARVAM_AGENT_ID'];
const assessment = [
  { id: 'introduce', title: 'Meet a classmate', objective: 'Introduce yourself and answer a question about where you are from.', detail: 'Check that the learner gives their name and responds to a simple follow-up.' },
  { id: 'canteen', title: 'Order at the canteen', objective: 'Order food or a drink, then repeat the price you hear.', detail: 'Give one price from 1–100 in Kannada; verify that the learner understands the amount.' },
  { id: 'directions', title: 'Find your way', objective: 'Ask for directions and respond to the instruction you hear.', detail: 'Give a left, right, or straight instruction; verify that the learner understood the direction.' },
];

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const supabaseConfig = () => ({ url: process.env.SUPABASE_URL?.replace(/\/+$/, ''),
  key: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY });
const voiceConfig = () => ({ org_id: process.env.SARVAM_ORG_ID, workspace_id: process.env.SARVAM_WORKSPACE_ID, app_id: process.env.SARVAM_AGENT_ID });
const missingVoice = () => voiceNames.filter(name => !process.env[name]);
const pronunciationKey = () => process.env.SARVAM_MODEL_API_KEY || process.env.Sarvam_API || process.env.SARVAM_API_KEY;

async function upstream(url, options = {}) {
  try { return await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10000) }); }
  catch { throw new RequestError(503, 'The connected service is temporarily unavailable. Try again.'); }
}

const curriculumQuery = {
  phrases: '/rest/v1/curriculum_phrases?select=*&order=display_order.asc',
  numbers: '/rest/v1/curriculum_numbers?select=*&order=numeral.asc',
  decks: '/rest/v1/curriculum_decks?select=*&order=display_order.asc',
  flashcards: '/rest/v1/curriculum_flashcards?select=*&order=deck_id.asc,display_order.asc',
};

async function curriculum() {
  const { url, key } = supabaseConfig();
  const previewAllowed = process.env.COURSE_PREVIEW === '1' || process.env.VERCEL !== '1';
  if ((!url || !key) && previewAllowed) return { ...coursePreview, assessment, storage: 'preview' };
  if (!url || !key) throw new RequestError(503, 'The Supabase curriculum connection is missing.');
  const entries = await Promise.all(Object.entries(curriculumQuery).map(async ([name, path]) => {
    const response = await upstream(url + path, { headers: { apikey: key } });
    if (!response.ok) throw new RequestError(503, 'The Supabase curriculum needs the course migration and seed.');
    return [name, await response.json()];
  }));
  const rows = Object.fromEntries(entries);
  if (rows.phrases.length !== 50 || rows.numbers.length !== 100 || rows.decks.length !== 5 || rows.flashcards.length !== 250) {
    throw new RequestError(503, 'The Supabase curriculum is incomplete. Apply the full course seed.');
  }
  return { ...rows, source: coursePreview.source, lessons: coursePreview.lessons, assessment, storage: 'supabase' };
}

function voiceContext(content, body) {
  const id = body.contentId;
  if (body.module === 'general') return { contentId: 'general', lesson: 'General practice', summary: 'Offer a simple introduction, campus help, directions or canteen role-play. Give one prompt at a time.' };
  if (body.module === 'assessment' && id === 'course-check') return { contentId: id, lesson: 'End-of-course check',
    summary: assessment.map(item => `${item.title}. ${item.objective} ${item.detail}`).join('\n') + '\nRun all three in order. Give brief spoken feedback on each task and finish with one specific item for the learner to practise.' };
  if (body.module === 'phrases') {
    const row = content.phrases.find(item => item.id === id);
    if (row) {
      const format = phrase => `${phrase.kannada} (${phrase.roman}) — ${phrase.english}`;
      const previous = content.phrases.filter(item => item.lesson === row.lesson - 1).slice(-2).map(format);
      const current = content.phrases.filter(item => item.lesson === row.lesson).map(format);
      const words = row.breakdown.map(word => `${word.form} (${word.headword ?? 'contextual form'}): ${word.meaning}`).join('; ');
      return { contentId: id, lesson: content.lessons[row.lesson - 1], summary: `Start on ${format(row)}. Word notes: ${words}. Prior review: ${previous.join(' / ') || 'first lesson'}. Current lesson: ${current.join(' / ')}. End with a short role-play.` };
    }
  }
  if (body.module === 'numbers') {
    const row = content.numbers.find(item => item.id === id);
    if (row && ['listen', 'say', 'sample'].includes(body.mode)) {
      const surround = content.numbers.filter(item => item.group_id === row.group_id && item.id !== id).slice(0, 9);
      const forms = [row, ...surround].map(item => `${item.numeral}: ${item.kannada}`).join(', ');
      const task = body.mode === 'listen' ? `Say only the target Kannada number ${row.kannada} first, then ask which number the learner heard. Do not give away the numeral.`
        : body.mode === 'say' ? `The learner sees the numeral ${row.numeral}. Ask them to say it in Kannada and wait before modelling ${row.kannada}.`
          : `Model ${row.kannada} once and invite the learner to repeat.`;
      return { contentId: id, lesson: row.group_id, summary: `${task} Verified course forms for this practice: ${forms}. Then use a short canteen price, fare, classroom number, or quantity example.` };
    }
  }
  if (body.module === 'flashcards') {
    const card = content.flashcards.find(item => item.id === id);
    if (card) return { contentId: id, lesson: content.decks.find(item => item.id === card.deck_id).title,
      summary: `On request pronounce ${card.headword} in Kannada. The learner reveals the meaning on their own. Do not give the English meaning or example before they say they revealed the card.${body.revealed === true ? ` This card is already revealed. Meaning: ${card.english}. Example: ${card.example.kannada}` : ''}` };
  }
  throw new RequestError(404, 'That practice item does not exist.');
}

const proxyPath = ({ org_id, workspace_id, app_id }) => `orgs/${encodeURIComponent(org_id)}/workspaces/${encodeURIComponent(workspace_id)}/apps/${encodeURIComponent(app_id)}/url`;

async function voiceEndpoint(body) {
  const missing = missingVoice();
  if (missing.length) throw new RequestError(503, `Voice setup is missing ${missing.join(', ')}.`);
  const config = voiceConfig();
  const version = Number(process.env.SARVAM_AGENT_VERSION || 0);
  const context = voiceContext(await curriculum(), body);
  return { ...config, ...(version ? { version } : {}), initial_language_name: 'Kannada', user_identifier_type: 'custom', user_identifier: randomUUID(),
    agent_variables: { module: body.module, lesson: context.lesson, content_id: context.contentId, practice_context: context.summary } };
}

async function proxyVoice(workerPath) {
  if (missingVoice().length) throw new RequestError(503, `Voice setup is missing ${missingVoice().join(', ')}.`);
  const path = proxyPath(voiceConfig());
  if (workerPath !== path) throw new RequestError(404, 'This voice agent is not configured for AI Anna.');
  const outgoing = new URL(`https://apps.sarvam.ai/api/app-runtime/${path}`);
  outgoing.searchParams.set('interaction_type', 'call');
  if (process.env.SARVAM_AGENT_VERSION) outgoing.searchParams.set('version', process.env.SARVAM_AGENT_VERSION);
  return upstream(outgoing, { headers: { 'X-API-Key': process.env.SARVAM_API_KEY } });
}

async function pronunciation(body) {
  const key = pronunciationKey();
  if (!key) throw new RequestError(503, 'Audio playback needs a Sarvam Model API key.');
  const course = await curriculum();
  const sets = { phrases: course.phrases, numbers: course.numbers, flashcards: course.flashcards };
  const row = Object.hasOwn(sets, body.module) && sets[body.module].find(item => item.id === body.contentId);
  if (!row) throw new RequestError(404, 'That pronunciation sample does not exist.');
  const result = await upstream('https://api.sarvam.ai/text-to-speech', { method: 'POST',
    headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({
      text: (row.kannada || row.headword).replace(/_{2,}/g, ''), language_code: 'kn-IN', model: 'bulbul:v3', speaker: 'shubh', output_audio_codec: 'mp3' }) });
  if (!result.ok) throw new RequestError(502, `Sarvam audio is unavailable (HTTP ${result.status}). Check model API access.`);
  const data = await result.json();
  if (typeof data.audios?.[0] !== 'string') throw new RequestError(502, 'Sarvam did not return audio.');
  return { audio: data.audios[0] };
}

export default async function handler(request, response) {
  const requestUrl = new URL(request.url, 'http://localhost');
  const send = (status, data) => {
    response.statusCode = status;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'private, no-store');
    response.end(JSON.stringify(data));
  };
  try {
    const scalar = requestUrl.searchParams.get('action');
    const proxy = requestUrl.pathname.startsWith('/api/sarvam/') ? requestUrl.pathname.slice('/api/sarvam/'.length) : requestUrl.searchParams.get('voiceProxy');
    if (!['GET','POST'].includes(request.method)) return send(405, { error: 'Use GET or POST.' });
    if (request.headers['sec-fetch-site'] === 'cross-site' || (request.headers.origin && new URL(request.headers.origin).host !== request.headers.host)) {
      return send(403, { error: 'Submit from the AI Anna page.' });
    }
    const body = request.method === 'POST' ? (typeof request.body === 'string' ? JSON.parse(request.body) : request.body ?? {}) : undefined;
    if (body && (typeof body !== 'object' || Array.isArray(body))) throw new RequestError(400, 'A JSON object is required.');
    if (proxy !== null) {
      if (request.method !== 'GET') return send(405, { error: 'Use GET for the voice session.' });
      const result = await proxyVoice(proxy);
      if (!result.ok) throw new RequestError(502, `Sarvam Voice Agents could not open a session (HTTP ${result.status}).`);
      return send(200, await result.json());
    }
    if (request.method === 'GET' && scalar === 'curriculum') return send(200, await curriculum());
    if (request.method === 'GET' && scalar === 'config') {
      return send(200, { pronunciationReady: Boolean(pronunciationKey()), voiceMissing: missingVoice() });
    }
    const action = body?.action || scalar;
    if (request.method === 'POST' && action === 'voice-session') return send(200, await voiceEndpoint(body));
    if (request.method === 'POST' && action === 'pronounce') return send(200, await pronunciation(body));
    throw new RequestError(404, 'That course action does not exist.');
  } catch (error) {
    if (error instanceof SyntaxError) return send(400, { error: 'Invalid JSON.' });
    return send(error.status || 503, { error: error.status ? error.message : 'The course service is temporarily unavailable.' });
  }
}