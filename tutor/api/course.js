import { createHmac } from 'node:crypto';
import coursePreview from '../course-seed.json' with { type: 'json' };

const ttl = 60 * 60 * 24 * 30;
const voiceNames = ['SARVAM_API_KEY', 'SARVAM_ORG_ID', 'SARVAM_WORKSPACE_ID', 'SARVAM_AGENT_ID'];
const assessment = [
  { id: 'introduce', title: 'Meet a classmate', objective: 'Introduce yourself and answer a question about where you are from.', detail: 'Check that the learner gives their name and responds to a simple follow-up.' },
  { id: 'canteen', title: 'Order at the canteen', objective: 'Order food or a drink, then repeat the price you hear.', detail: 'Give one price from 1–100 in Kannada; verify that the learner understands the amount.' },
  { id: 'directions', title: 'Find your way', objective: 'Ask for directions and respond to the instruction you hear.', detail: 'Give a left, right, or straight instruction; verify that the learner understood the direction.' },
];

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const authConfig = () => ({ url: process.env.SUPABASE_URL?.replace(/\/+$/, ''),
  key: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY });
const voiceConfig = () => ({ org_id: process.env.SARVAM_ORG_ID, workspace_id: process.env.SARVAM_WORKSPACE_ID, app_id: process.env.SARVAM_AGENT_ID });
const missingVoice = () => voiceNames.filter(name => !process.env[name]);

async function upstream(url, options = {}) {
  try { return await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10000) }); }
  catch { throw new RequestError(503, 'The connected service is temporarily unavailable. Try again.'); }
}

function supabase(path, { method = 'GET', jwt, body, prefer } = {}) {
  const { url, key } = authConfig();
  if (!url || !key) throw new RequestError(503, 'Supabase sign-in and sync are not configured.');
  const headers = { apikey: key };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  if (body) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  return upstream(`${url}${path}`, { method, headers, body: body && JSON.stringify(body) });
}

const curriculumQuery = {
  phrases: '/rest/v1/curriculum_phrases?select=*&order=display_order.asc',
  numbers: '/rest/v1/curriculum_numbers?select=*&order=numeral.asc',
  decks: '/rest/v1/curriculum_decks?select=*&order=display_order.asc',
  flashcards: '/rest/v1/curriculum_flashcards?select=*&order=deck_id.asc,display_order.asc',
};

async function curriculum() {
  const { url, key } = authConfig();
  const previewAllowed = process.env.COURSE_PREVIEW === '1' || process.env.VERCEL !== '1';
  if ((!url || !key) && previewAllowed) return { ...coursePreview, assessment, storage: 'preview' };
  const entries = await Promise.all(Object.entries(curriculumQuery).map(async ([name, path]) => {
    const response = await supabase(path);
    if (!response.ok) throw new RequestError(503, 'The Supabase curriculum needs the course migration and seed.');
    return [name, await response.json()];
  }));
  const rows = Object.fromEntries(entries);
  if (rows.phrases.length !== 50 || rows.numbers.length !== 100 || rows.decks.length !== 5 || rows.flashcards.length !== 250) {
    throw new RequestError(503, 'The Supabase curriculum is incomplete. Apply the full course seed.');
  }
  return { ...rows, source: coursePreview.source, lessons: coursePreview.lessons, assessment, storage: 'supabase' };
}

function cookie(header, name) {
  return String(header || '').split(';').map(value => value.trim()).find(value => value.startsWith(`${name}=`))?.slice(name.length + 1);
}

function writeCookies(request, response, tokens) {
  const secure = process.env.VERCEL === '1' || request.socket?.encrypted ? '; Secure' : '';
  response.setHeader('Set-Cookie', ['access', 'refresh'].map(name =>
    `anna_${name}=${tokens?.[`${name}_token`] || ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${tokens ? ttl : 0}${secure}`));
}

async function identify(request, response) {
  const current = cookie(request.headers.cookie, 'anna_access');
  const refresh = cookie(request.headers.cookie, 'anna_refresh');
  if (current) {
    const user = await supabase('/auth/v1/user', { jwt: current });
    if (user.ok) return { user: await user.json(), jwt: current };
    if (![401, 403].includes(user.status)) throw new RequestError(503, 'Supabase could not verify sign-in. Try again.');
  }
  if (!refresh) return null;
  const next = await supabase('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: refresh } });
  if (!next.ok) {
    if (![400, 401, 403].includes(next.status)) throw new RequestError(503, 'Supabase could not renew sign-in. Try again.');
    writeCookies(request, response, null);
    return null;
  }
  const session = await next.json();
  writeCookies(request, response, session);
  return { user: session.user, jwt: session.access_token };
}

async function authenticate(action, body, request, response) {
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !password || password.length > 256) {
    throw new RequestError(400, 'Enter your email address and password.');
  }
  if (action === 'sign-up' && password.length < 8) throw new RequestError(400, 'Choose a password of at least 8 characters.');
  const endpoint = action === 'sign-in' ? '/auth/v1/token?grant_type=password' : '/auth/v1/signup';
  const result = await supabase(endpoint, { method: 'POST', body: { email, password } });
  if (!result.ok) throw new RequestError(result.status === 429 ? 429 : 400,
    result.status === 429 ? 'Too many attempts. Wait before trying again.' : action === 'sign-in' ? 'Sign-in failed. Check your credentials and email confirmation.' : 'Could not create the account. Check your email and password.');
  const session = await result.json();
  if (session.access_token && session.refresh_token) writeCookies(request, response, session);
  return { signedIn: Boolean(session.access_token), confirmationRequired: !session.access_token };
}

function validateProgress(body) {
  const lessons = coursePreview.lessons.length;
  const ids = { phrases: Array.from({ length: lessons }, (_, i) => `lesson-${i + 1}`),
    numbers: ['one-ten', 'teens', 'tens', 'compound'], flashcards: coursePreview.decks.map(deck => deck.id), assessment: ['course-check'] };
  if (!Object.hasOwn(ids, body.module) || !ids[body.module].includes(body.contentId) || !body.state || typeof body.state !== 'object'
    || Array.isArray(body.state) || JSON.stringify(body.state).length > 9000) throw new RequestError(400, 'Invalid progress.');
  const { cursor, known, review, reviewing, order, revealed } = body.state;
  if (!Number.isInteger(cursor) || cursor < 0 || cursor > 100) throw new RequestError(400, 'Invalid progress position.');
  if (body.module === 'flashcards') {
    const deck = new Set(coursePreview.flashcards.filter(c => c.deck_id === body.contentId).map(c => c.id));
    if (![known, review, order].every(items => Array.isArray(items) && items.length <= 50 && new Set(items).size === items.length && items.every(id => deck.has(id)))
      || typeof reviewing !== 'boolean' || typeof revealed !== 'boolean' || cursor > order.length) throw new RequestError(400, 'Invalid flashcard progress.');
  }
  return { module: body.module, content_id: body.contentId, state: body.state, updated_at: new Date().toISOString() };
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

async function voiceEndpoint(body, session) {
  const missing = missingVoice();
  if (missing.length) throw new RequestError(503, `Voice setup is missing ${missing.join(', ')}.`);
  const config = voiceConfig();
  const version = Number(process.env.SARVAM_AGENT_VERSION || 0);
  const userIdentifier = createHmac('sha256', process.env.SARVAM_API_KEY).update(session.user.id).digest('hex').slice(0,32);
  const context = voiceContext(await curriculum(), body);
  return { ...config, ...(version ? { version } : {}), initial_language_name: 'Kannada', user_identifier_type: 'custom', user_identifier: userIdentifier,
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
  const key = process.env.SARVAM_MODEL_API_KEY || process.env.Sarvam_API || process.env.SARVAM_API_KEY;
  if (!key) throw new RequestError(503, 'Audio playback needs SARVAM_API_KEY or SARVAM_MODEL_API_KEY.');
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
    if (request.method === 'POST' && request.headers.origin && new URL(request.headers.origin).host !== request.headers.host) {
      return send(403, { error: 'Submit from the AI Anna page.' });
    }
    const body = request.method === 'POST' ? (typeof request.body === 'string' ? JSON.parse(request.body) : request.body ?? {}) : undefined;
    if (body && (typeof body !== 'object' || Array.isArray(body))) throw new RequestError(400, 'A JSON object is required.');
    if (proxy !== null) {
      if (request.method !== 'GET') return send(405, { error: 'Use GET for the voice session.' });
      const session = await identify(request, response);
      if (!session) throw new RequestError(401, 'Sign in to start a voice session.');
      const result = await proxyVoice(proxy);
      if (!result.ok) throw new RequestError(502, `Sarvam Voice Agents could not open a session (HTTP ${result.status}).`);
      return send(200, await result.json());
    }
    if (request.method === 'GET' && scalar === 'curriculum') return send(200, await curriculum());
    if (request.method === 'GET' && scalar === 'config') {
      const { url, key } = authConfig();
      return send(200, { authReady: Boolean(url && key), voiceMissing: missingVoice() });
    }
    const action = body?.action || scalar;
    if (request.method === 'POST' && ['sign-in','sign-up'].includes(action)) return send(200, await authenticate(action, body, request, response));
    if (request.method === 'POST' && action === 'sign-out') {
      const session = await identify(request, response);
      if (session) await supabase('/auth/v1/logout?scope=local', { method: 'POST', jwt: session.jwt });
      writeCookies(request, response, null);
      return send(200, { signedIn: false });
    }
    const session = await identify(request, response);
    if (request.method === 'GET' && action === 'session') return send(200, { signedIn: Boolean(session), learnerId: session?.user?.id, email: session?.user?.email });
    if (!session) throw new RequestError(401, 'Sign in to save progress or start voice practice.');
    if (request.method === 'POST' && action === 'voice-session') return send(200, await voiceEndpoint(body, session));
    if (request.method === 'POST' && action === 'pronounce') return send(200, await pronunciation(body));
    if (action === 'progress') {
      if (request.method === 'GET') {
        const result = await supabase('/rest/v1/anna_learner_progress?select=module,content_id,state,updated_at&order=updated_at.desc', { jwt: session.jwt });
        if (!result.ok) throw new RequestError(503, 'Could not load your saved progress. Try again.');
        return send(200, await result.json());
      }
      const row = validateProgress(body);
      const result = await supabase('/rest/v1/anna_learner_progress?on_conflict=user_id,module,content_id', {
        method: 'POST', jwt: session.jwt, body: { ...row, user_id: session.user.id }, prefer: 'resolution=merge-duplicates,return=minimal' });
      if (!result.ok) throw new RequestError(503, 'Could not save your progress. Try again.');
      return send(200, { saved: true, updatedAt: row.updated_at });
    }
    throw new RequestError(404, 'That course action does not exist.');
  } catch (error) {
    if (error instanceof SyntaxError) return send(400, { error: 'Invalid JSON.' });
    return send(error.status || 503, { error: error.status ? error.message : 'The course service is temporarily unavailable.' });
  }
}
