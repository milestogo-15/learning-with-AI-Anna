import { cardsInDeck, deckProgress, gradeCard, numberGroups, reviewCards, shuffle } from './course-state.mjs';
import { voiceSession } from './voice.mjs';

const element = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
const view = element('view');
const dialog = element('account-dialog');
const state = { page: 'home', lesson: 1, group: 'one-ten', deck: 'people', numberMode: 'say', authenticated: false, config: {}, records: [], busy: false, voice: null };
let finishGrade;
let saveQueue = Promise.resolve();
let audio;
const localKey = () => `anna-course:${state.learnerId || 'preview'}`;
const safeRead = () => { try { return JSON.parse(localStorage.getItem(localKey()) || '[]'); } catch { return []; } };
const localSave = () => { try { localStorage.setItem(localKey(), JSON.stringify(state.records)); } catch { /* Progress can still sync to the server. */ } };
const status = text => { element('app-status').textContent = text; };
const button = (text, action, type = 'secondary', attributes = '') => `<button class="${type}" type="button" data-action="${action}" ${attributes}>${text}</button>`;
const link = (text, page) => `<a class="secondary" href="#${page}">${text}</a>`;
const route = () => location.hash.slice(1);

async function api(action, data) {
  const response = await fetch(`/api/course${data ? '' : `?action=${action}`}`, data ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...data }),
  } : {});
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'The course is temporarily unavailable.');
  return result;
}

function row(module, id) { return state.records.find(item => item.module === module && item.content_id === id)?.state; }

function restoreSelections() {
  const recent = module => state.records.find(item => item.module === module)?.content_id;
  state.deck = recent('flashcards') ?? 'people';
  state.lesson = Number(recent('phrases')?.split('-')[1] ?? 1);
  state.group = recent('numbers') ?? 'one-ten';
}

function save(module, contentId, progress) {
  const entry = { module, content_id: contentId, state: progress, updated_at: new Date().toISOString() };
  state.records = [entry, ...state.records.filter(item => item.module !== module || item.content_id !== contentId)];
  localSave();
  if (!state.authenticated) return;
  const learner = state.learnerId;
  saveQueue = saveQueue.catch(() => {}).then(async () => {
    if (!state.authenticated || state.learnerId !== learner) return;
    try { await api('progress', { module, contentId, state: progress }); }
    catch (error) { status(`${error.message} Your progress is saved on this device.`); }
  });
}

async function loadAccount() {
  const result = await api('session');
  state.authenticated = result.signedIn;
  state.learnerId = result.learnerId;
  state.email = result.email;
  state.records = safeRead();
  if (state.authenticated) {
    const cloud = await api('progress');
    const queued = state.records.filter(local => {
      const synced = cloud.find(item => item.module === local.module && item.content_id === local.content_id);
      return !synced || Date.parse(local.updated_at) > Date.parse(synced.updated_at);
    });
    state.records = cloud;
    for (const local of queued.reverse()) save(local.module, local.content_id, local.state);
    localSave();
  }
  restoreSelections();
}

function heading(title, note) {
  return `<div class="page-header"><a class="back" href="#home">← Home</a><h1 tabindex="-1">${title}</h1><p>${note}</p></div>`;
}

function progress(value, total, label) {
  return `<div class="progress-line"><progress aria-label="Progress" value="${value}" max="${total}"></progress><p>${label}</p></div>`;
}

function startButton(module, id, label = 'Practise with Anna', mode = '') {
  return button(label, 'voice', 'primary', `data-module="${module}" data-id="${id}" data-mode="${mode}"`);
}

function listenButton(module, id) { return button('Listen in Kannada', 'pronounce', 'secondary', `data-module="${module}" data-id="${id}"`); }

function renderHome() {
  const modules = [ ['phrases','ಅ','Everyday Phrases','50 phrases across 10 lessons'], ['numbers','12','Numbers 1–100','Hear numbers and say them aloud'], ['flashcards','▤','Word Flashcards','250 words in five decks'] ];
  return `<section class="hero"><div class="hero-copy"><h1 tabindex="-1">Speak Kannada with Anna</h1><p>Build confidence for real conversations on campus, at the canteen, and around Bengaluru.</p>
    <div class="actions">${startButton('general','general','Talk to Anna')}${state.records.length ? button('Continue learning','resume') : ''}</div></div>
    <img src="/bengaluru-neighbourhood.jpg" alt="Children in colourful pattu pavadai and kurtas play beneath trees beside a green-and-yellow auto-rickshaw in Bengaluru." width="1260" height="840" fetchpriority="high"></section>
    <h2 class="tools-title">Choose what to practise</h2><nav class="modules" aria-label="Course modules">${modules.map(([page,icon,title,note]) =>
      `<a class="module" href="#${page}"><span class="module-icon" aria-hidden="true">${icon}</span><span><strong>${title}</strong><small>${note}</small></span><span aria-hidden="true">→</span></a>`).join('')}</nav>
    <section class="course-check"><div><strong>End-of-course check</strong><p>Try three short conversations with Anna.</p></div>${link('View course check','assessment')}</section>
    ${state.course.storage === 'preview' ? '<p class="notice">Preview mode · Progress is saved on this device.</p>' : ''}`;
}

function phraseRows() { return state.course.phrases.filter(item => item.lesson === state.lesson); }

function renderPhrases() {
  const rows = phraseRows();
  const id = `lesson-${state.lesson}`;
  const i = Math.min(row('phrases',id)?.cursor || 0, rows.length - 1);
  const phrase = rows[i];
  const earlier = state.course.phrases.filter(item => item.lesson === state.lesson - 1).slice(-2);
  const option = (title,j) => `<option value="${j+1}" ${j+1 === state.lesson ? 'selected' : ''}>${j+1}. ${escape(title)}</option>`;
  return `<section class="module-page">${heading('Everyday Phrases','Use polite Kannada with classmates, staff, and people you’ve just met.')}
    <div class="panel"><div class="toolbar"><h2>Lesson ${state.lesson} of 10</h2><select id="lesson" aria-label="Select lesson">${state.course.lessons.map(option).join('')}</select></div>
    ${progress(i+1,5,`Phrase ${i+1} of 5`)}
    ${earlier.length ? `<details><summary>Review the previous lesson</summary>${earlier.map(item => `<p><span lang="kn">${escape(item.kannada)}</span> · ${escape(item.english)}</p>`).join('')}</details>` : ''}
    <div class="lesson-phrase"><strong lang="kn">${escape(phrase.kannada)}</strong><p>${escape(phrase.roman)}</p><p>${escape(phrase.english)}</p></div><p class="usage">${escape(phrase.usage)}</p>
    <details><summary>Word-by-word breakdown</summary><ul class="breakdown">${phrase.breakdown.map(word => `<li><strong lang="kn">${escape(word.form)}</strong> · ${escape(word.meaning)}<small>${word.alar ? `<a href="${escape(word.alar.link)}" target="_blank" rel="noreferrer">Alar · <span lang="kn">${escape(word.alar.headword)}</span></a>` : 'Course gloss · Instructor review pending'}</small></li>`).join('')}</ul></details>
    <div class="actions">${startButton('phrases',phrase.id)}${listenButton('phrases',phrase.id)}${i ? button('Previous phrase','phrase-prev') : ''}${button(i === 4 ? state.lesson === 10 ? 'Finish course phrases' : 'Next lesson' : 'Next phrase','phrase-next')}</div>
    </div></section>`;
}

function numberState() {
  const items = state.course.numbers.filter(item => item.group_id === state.group);
  const saved = row('numbers',state.group) || { cursor: 0, seen: [] };
  const itemsById = new Map(items.map(item => [item.id,item]));
  const order = saved.order?.length === items.length && saved.order.every(id => itemsById.has(id)) ? saved.order.map(id => itemsById.get(id)) : items;
  return { saved, order, selected: order[Math.min(saved.cursor,order.length - 1)] };
}

function renderNumbers() {
  const { saved, order, selected } = numberState();
  const listening = state.numberMode === 'listen';
  const model = state.numberMode === 'model';
  return `<section class="module-page">${heading('Numbers 1–100','Start with the first ten, then practise teens, tens, and mixed numbers.')}
    <div class="panel"><div class="toolbar"><h2>Number group</h2><select id="number-group" aria-label="Select number group">${numberGroups.map(([id,title]) => `<option value="${id}" ${id === state.group ? 'selected':''}>${title}</option>`).join('')}</select></div>
    ${progress(saved.seen.length,order.length,`${saved.seen.length} of ${order.length} practised`)}
    <div class="segmented" aria-label="Practice mode">${[['say','See and say'],['listen','Hear and identify'],['model','Study forms']].map(([id,title]) => button(title,'number-mode','secondary',`data-id="${id}" aria-pressed="${state.numberMode === id}"`)).join('')}</div>
    <div class="number-display">${listening ? '<p>Listen to Anna, then say which number you heard.</p>' : `<strong>${selected.numeral}</strong>`}
    ${model ? `<p lang="kn">${escape(selected.kannada)}</p><p>${escape(selected.roman)}</p>` : ''}</div>
    ${model ? `<details><summary>Source and pronunciation notes</summary><p>${selected.alar ? `<a href="${escape(selected.alar.link)}" target="_blank" rel="noreferrer">Alar source ↗</a>` : 'Compound spoken form · Instructor review pending.'}</p>${selected.supporting.map(item => `<a href="${escape(item.link)}" target="_blank" rel="noreferrer" lang="kn">${escape(item.headword)}</a> `).join('')}</details>` : ''}
    <div class="actions">${startButton('numbers',selected.id,'Practise with Anna',listening?'listen':model?'sample':'say')}${model ? listenButton('numbers',selected.id) : ''}${button('Practised · Next number','number-next')}${saved.seen.length === order.length ? button('Mix the order','number-mix') : ''}</div></div></section>`;
}

function flash() { return deckProgress(state.course,state.deck,row('flashcards',state.deck)); }

function renderFlashcards() {
  const deck = state.course.decks.find(item => item.id === state.deck);
  const saved = flash();
  const card = state.course.flashcards.find(item => item.id === saved.order[saved.cursor]);
  const header = `<div class="toolbar"><h2>${escape(deck.title)}</h2><select id="deck" aria-label="Select deck">${state.course.decks.map(item=>`<option value="${item.id}" ${item.id===state.deck?'selected':''}>${escape(item.title)}</option>`).join('')}</select></div>`;
  const open = `<section class="module-page">${heading('Word Flashcards','Recall the meaning, tap to reveal, and decide whether to review it again.')}<div class="panel">${header}`;
  if (!card) return `${open}<h2>Deck complete</h2><p><strong>${saved.known.length} of 50</strong> marked as known. ${saved.review.length} in your review queue.</p><div class="actions">${button('Retry review queue','review-deck','primary',saved.review.length?'':'disabled')}${button('Start deck again','restart-deck')}</div></div></section>`;
  return `${open}${progress(saved.cursor,saved.order.length,`${saved.cursor + 1} of ${saved.order.length}${saved.reviewing?' · Review':''}`)}
    <button type="button" class="flashcard" id="flashcard" data-action="reveal" aria-expanded="${saved.revealed}" aria-label="${escape(card.roman)}. ${saved.revealed?'Hide':'Reveal'} the meaning">
    <span class="flashcard-roman" lang="kn-Latn">${escape(card.roman)}</span>
    <span class="flashcard-script" lang="kn">${escape(card.headword)}</span>
    ${saved.revealed ? `<span class="meaning">${escape(card.english)}</span><span class="example" lang="kn">${escape(card.example.kannada)}</span><span>${escape(card.example.english)}</span>` : '<span>Tap to reveal</span>'}</button>
    <p id="flash-status" class="flash-status" role="status">Swipe left to review or right if you knew it.</p><div class="actions">${button('← Review again','grade-review','grade')}${button('I knew it →','grade-known','grade known')}</div>
    <div class="actions" style="margin-top:12px">${listenButton('flashcards',card.id)}${startButton('flashcards',card.id,'Talk to Anna')} ${saved.revealed ? `<a class="back" href="${escape(card.alar.link)}" target="_blank" rel="noreferrer">Alar entry ↗</a>`:''}</div></div></section>`;
}

function renderAssessment() {
  return `<section class="module-page">${heading('End-of-course check','Try three short spoken exchanges. Anna will give you one thing to practise next.')}
    <div class="panel"><ol class="assessment">${state.course.assessment.map(task=>`<li><strong>${escape(task.title)}</strong><br>${escape(task.objective)}</li>`).join('')}</ol>
    ${row('assessment','course-check') ? '<p class="muted">You recently opened this check.</p>' : ''}${startButton('assessment','course-check','Start spoken check')}</div></section>`;
}

function renderVoice() {
  const title = state.voiceContext?.title || 'Practice with Anna';
  return `<section class="voice"><div class="panel"><div id="voice-orb" class="voice-orb" aria-hidden="true">◉</div><h1 tabindex="-1">${escape(title)}</h1><p class="muted">Speak naturally and wait for Anna to respond.</p><p id="voice-state" class="voice-state" role="status">Connecting…</p>
    <div class="actions">${button('Repeat','repeat','secondary','disabled')}${button('Slower','slower','secondary','disabled')}${button('Mute','mute','secondary','disabled aria-pressed="false"')}${button('End practice','end','secondary end')}${button('Try again','retry','primary','hidden')}${button('Sign in','voice-sign-in','secondary','hidden')}</div></div></section>`;
}

const renderers = { home: renderHome, phrases: renderPhrases, numbers: renderNumbers, flashcards: renderFlashcards, assessment: renderAssessment, voice: renderVoice };

function render() {
  element('account').textContent = state.authenticated ? 'Account' : 'Sign in';
  view.innerHTML = renderers[state.page]();
}

async function stopVoice() {
  const old = state.voice;
  state.voice = null;
  if (old) try { await old.stop(); } catch { /* Closing the view still resets the session. */ }
}

function changePage(page) {
  if (state.page === 'voice' && page !== 'voice') { state.voiceContext = null; void stopVoice(); }
  if (finishGrade) { clearTimeout(finishGrade); finishGrade = undefined; }
  audio?.pause();
  status('');
  state.page = page;
  render();
  view.querySelector('h1')?.focus({ preventScroll:true });
  scrollTo(0,0);
}

function homeResume() {
  const last = state.records[0];
  if (!last) return;
  if (last.module === 'phrases') state.lesson = Number(last.content_id.split('-')[1]);
  if (last.module === 'numbers') state.group = last.content_id;
  if (last.module === 'flashcards') state.deck = last.content_id;
  location.hash = last.module;
  changePage(last.module);
}

function showVoiceState({ phase, canReplay, muted, error }) {
  if (state.page !== 'voice' || !element('voice-state')) return;
  const labels = { connecting: 'Connecting…', listening: 'Listening', speaking: 'Anna is speaking', replaying: 'Replaying Anna', disconnected: 'The connection ended. Try again.', error: 'Voice practice could not start. Try again.', idle: 'Connecting…' };
  element('voice-state').textContent = error || labels[phase] || 'Connecting…';
  element('voice-orb').dataset.speaking = String(phase === 'speaking');
  const controls = view.querySelectorAll('[data-action="repeat"],[data-action="slower"]');
  for (const control of controls) control.disabled = !canReplay;
  const mute = view.querySelector('[data-action="mute"]');
  mute.disabled = !['listening','speaking'].includes(phase);
  mute.textContent = muted ? 'Unmute' : 'Mute';
  mute.setAttribute('aria-pressed', String(Boolean(muted)));
  view.querySelector('[data-action="retry"]').hidden = !['disconnected','error'].includes(phase);
  view.querySelector('[data-action="voice-sign-in"]').hidden = state.authenticated || !state.config.authReady;
}

async function beginVoice(context) {
  const old = state.voice;
  state.voice = null;
  state.voiceContext = context;
  state.page = 'voice';
  audio?.pause(); status(''); render(); scrollTo(0,0);
  if (old) void old.stop().catch(() => {});
  if (state.config.voiceMissing?.length) return showVoiceState({ phase: 'error', error: `Voice setup needs ${state.config.voiceMissing.join(', ')}.` });
  if (!state.authenticated) return showVoiceState({ phase: 'error', error: 'Sign in to start speaking with Anna.' });
  try {
    const config = await api('voice-session', context);
    if (state.voiceContext !== context || state.page !== 'voice') return;
    let session;
    session = voiceSession(config, snapshot => {
      if (state.voice !== session) return;
      showVoiceState(snapshot);
      if (snapshot.phase === 'error' || snapshot.phase === 'disconnected') void stopVoice();
    });
    state.voice = session;
    await session.start();
  } catch (error) {
    if (state.voiceContext !== context || state.page !== 'voice') return;
    await stopVoice();
    showVoiceState({ phase: 'error', error: error.name === 'NotAllowedError' ? 'Microphone access was denied. Allow it in your browser and try again.' : error.message });
  }
}

function leaveVoice() {
  const context = state.voiceContext;
  const target = context?.returnTo || 'home';
  if (state.voice && context?.module === 'assessment') save('assessment','course-check',{ cursor: 1 });
  changePage(target);
}

function accountForm() {
  const underway = Boolean(state.voice);
  if (underway) return;
  const holder = element('account-content');
  const accountText = `<h2 id="account-title">${state.authenticated ? 'Your account' : 'Sign in to AI Anna'}</h2>`;
  if (state.authenticated) holder.innerHTML = `${accountText}<p>${escape(state.email)}</p>${button('Sign out','sign-out')}`;
  else if (!state.config.authReady) holder.innerHTML = `${accountText}<p>Supabase sign-in is unavailable in this preview. You can practise and save progress on this device.</p>`;
  else holder.innerHTML = `${accountText}<p>Sign in to sync progress across devices and speak with Anna.</p><form id="login" class="account-form"><label>Email<input name="email" type="email" autocomplete="email" required maxlength="254"></label><label>Password<input name="password" type="password" autocomplete="current-password" required maxlength="256"></label><div class="actions"><button class="primary" type="submit" value="sign-in">Sign in</button><button class="secondary" type="submit" value="sign-up">Create account</button></div><p id="account-status" role="status" class="notice"></p></form>`;
  if (!dialog.open) dialog.showModal();
}

function grade(known) {
  if (finishGrade) return;
  const saved = flash();
  if (!saved.order[saved.cursor]) return;
  save('flashcards',state.deck,gradeCard(saved,known));
  const feedback = element('flash-status');
  if (!feedback) return;
  feedback.dataset.result = known ? 'known' : 'review';
  feedback.textContent = known ? '✓ Marked as known' : 'Added to your review queue';
  view.querySelectorAll('.grade').forEach(control => { control.disabled = true; });
  finishGrade = setTimeout(() => { finishGrade = undefined; render(); element('flashcard')?.focus({ preventScroll:true }); }, 700);
}

let swipe;
let lastSwipe = 0;
view.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.target.closest('#flashcard')) return;
  swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
view.addEventListener('pointercancel', () => { swipe = null; });
view.addEventListener('pointerup', event => {
  if (swipe?.id !== event.pointerId) return;
  const dx = event.clientX - swipe.x;
  const dy = event.clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) < 55 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
  lastSwipe = Date.now();
  grade(dx > 0);
});

document.addEventListener('click', async event => {
  const target = event.target.closest('button');
  if (!target || target.disabled || !state.course) return;
  if (target.id === 'account') return accountForm();
  const { action, id, module, mode } = target.dataset;
  if (action === 'resume') return homeResume();
  if (action === 'voice-sign-in') return accountForm();
  if (action === 'voice') return beginVoice({ module, contentId: id, mode, revealed: module === 'flashcards' && flash().revealed,
    returnTo: state.page, title: module === 'general' ? 'Talk to Anna' : view.querySelector('h1').textContent });
  if (action === 'end') return leaveVoice();
  if (action === 'retry') return beginVoice(state.voiceContext);
  if (action === 'mute') return state.voice?.mute();
  if (action === 'repeat' || action === 'slower') {
    try { await state.voice?.repeat(action === 'repeat' ? 1 : .72); } catch (error) { status(error.message); }
    return;
  }
  if (action === 'sign-out') {
    await saveQueue;
    try { await api('sign-out',{}); await loadAccount(); dialog.close(); render(); status('Signed out.'); } catch (error) { status(error.message); }
    return;
  }
  if (action === 'pronounce') {
    if (!state.authenticated) return accountForm();
    const activePage = state.page;
    target.disabled = true;
    status('Loading Kannada audio…');
    try {
      const result = await api('pronounce',{ module, contentId:id });
      if (state.page !== activePage) return;
      audio?.pause(); audio = new Audio(`data:audio/mpeg;base64,${result.audio}`); await audio.play(); status('');
    } catch (error) { if (state.page === activePage) status(error.message); }
    finally { target.disabled = false; }
    return;
  }
  if (action === 'phrase-prev' || action === 'phrase-next') {
    const lessonId = `lesson-${state.lesson}`;
    const position = row('phrases',lessonId)?.cursor || 0;
    if (action === 'phrase-next' && position === 4) {
      save('phrases',lessonId,{ cursor:4, complete:true });
      if (state.lesson < 10) { state.lesson++; save('phrases',`lesson-${state.lesson}`, row('phrases',`lesson-${state.lesson}`) || { cursor:0 }); }
      else { location.hash = 'assessment'; return; }
    } else save('phrases',lessonId,{ cursor:Math.max(0,position+(action === 'phrase-prev'?-1:1)) });
    render();
  }
  if (action === 'number-mode') { state.numberMode = id; render(); }
  if (action === 'number-next' || action === 'number-mix') {
    const { saved, order, selected } = numberState();
    if (action === 'number-mix') save('numbers',state.group,{ ...saved, cursor:0, order:shuffle(order).map(item=>item.id) });
    else save('numbers',state.group,{ ...saved, cursor:(saved.cursor+1)%order.length, seen:[...new Set([...saved.seen,selected.id])] });
    render();
  }
  if (action === 'reveal' && !finishGrade && Date.now()-lastSwipe > 500) {
    const saved = flash(); save('flashcards',state.deck,{ ...saved, revealed:!saved.revealed });
    render(); element('flashcard').focus({ preventScroll:true });
  }
  if (action === 'grade-known' || action === 'grade-review') grade(action === 'grade-known');
  if (action === 'review-deck') { save('flashcards',state.deck,reviewCards(flash())); render(); }
  if (action === 'restart-deck') { save('flashcards',state.deck,deckProgress(state.course,state.deck)); render(); }
});

view.addEventListener('change', event => {
  const { id, value } = event.target;
  if (id === 'lesson') { state.lesson = Number(value); save('phrases',`lesson-${value}`,row('phrases',`lesson-${value}`) || { cursor:0 }); }
  if (id === 'number-group') { state.group = value; save('numbers',value,row('numbers',value) || { cursor:0,seen:[] }); }
  if (id === 'deck') {
    if (finishGrade) clearTimeout(finishGrade);
    finishGrade = undefined;
    state.deck = value;
    save('flashcards',value,flash());
  }
  render();
});

document.addEventListener('submit', async event => {
  if (event.target.id !== 'login') return;
  event.preventDefault();
  const form = event.target;
  const data = Object.fromEntries(new FormData(form));
  const message = element('account-status');
  form.querySelectorAll('button').forEach(control => { control.disabled = true; });
  try {
    const result = await api(event.submitter.value,data);
    if (result.confirmationRequired) { message.textContent = 'Check your email to confirm your account, then sign in.'; return; }
    await loadAccount(); dialog.close();
    if (state.page === 'voice') return beginVoice(state.voiceContext);
    render(); status('Signed in. Progress sync is active.');
  } catch (error) { message.textContent = error.message; }
  finally { form.querySelectorAll('button').forEach(control => { control.disabled = false; }); }
});

window.addEventListener('hashchange', () => { const page = route(); if (state.course && Object.hasOwn(renderers,page) && page !== 'voice' && state.page !== page) changePage(page); });
window.addEventListener('pagehide', () => { audio?.pause(); void stopVoice(); });

try {
  [state.course,state.config] = await Promise.all([api('curriculum'),api('config')]);
  if (state.config.authReady) { try { await loadAccount(); } catch (error) { status(error.message); } }
  else { state.records = safeRead(); restoreSelections(); }
  state.page = Object.hasOwn(renderers,route()) && route() !== 'voice' ? route() : 'home';
  render();
} catch (error) {
  view.innerHTML = `<p class="notice" role="status">${escape(error.message)} <a href="/">Try again</a></p>`;
} finally { view.setAttribute('aria-busy','false'); }
