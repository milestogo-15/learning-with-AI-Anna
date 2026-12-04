import { lessons } from './lessons.mjs';
import { nextTurn, updateWord } from './practice.mjs';

const element = id => document.getElementById(id);
const escape = value => String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
const saved = (storage, key, defaultValue) => {
  try { return JSON.parse(storage.getItem(key)) ?? defaultValue; } catch { return defaultValue; }
};
const remember = (storage, key, value) => { try { storage.setItem(key, JSON.stringify(value)); } catch { /* Practice is available without browser storage. */ } };
const strong = (kannada, roman) => `<strong lang="kn">${escape(kannada)}</strong><p>${escape(roman)}</p>`;
const status = message => { element('status').textContent = message; };
const detail = element('detail');
const state = {
  tab: 'chat', topic: 'everyday', conversation: {}, progress: saved(localStorage, 'anna-progress', {}),
  levels: saved(localStorage, 'anna-levels', {}), study: null, busy: false, sequence: 0,
  access: saved(sessionStorage, 'anna-access', ''), voice: false, providerReady: false,
};
let vocabulary;
let player;
let recorder;

async function request(body) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.access) headers['X-Tutor-Code'] = state.access;
  const response = await fetch('/api/tutor', { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || 'The tutor service is unavailable.');
  return data;
}

function currentChat() {
  return state.conversation[state.topic] ??= { index: 0, level: state.levels[state.topic] ?? 0, hint: false, turns: [] };
}

function currentBatch() { return vocabulary.batches.find(batch => batch.id === state.topic); }

function startStudy(review = false) {
  const words = currentBatch().words;
  const due = words.filter(word => (state.progress[word.id]?.due ?? Infinity) <= Date.now());
  state.study = { ids: (review ? due : words).map(word => word.id), index: 0, result: null, correct: 0, review };
}

function currentWord() { return currentBatch().words.find(word => word.id === state.study.ids[state.study.index]); }

function setTopic(topic) {
  if (state.busy || recorder) return;
  state.topic = topic;
  state.study = null;
  state.sequence++;
  status('');
  render();
}

function audioTools() {
  return `<button class="quiet" id="listen" type="button">Listen in Kannada</button><button class="quiet" id="record" type="button">Speak</button>`;
}

function renderChat() {
  const conversation = currentChat();
  const topic = lessons[state.topic];
  const drill = topic.drills[conversation.index];
  const terms = currentBatch().words;
  const anchor = terms.find(word => word.headword === drill.word);
  const last = conversation.turns.at(-1);
  const summary = `<header><h2>Role-play</h2><span class="subtle">Step ${conversation.index + 1} of ${topic.drills.length}</span></header>`;
  const partner = last?.partnerKannada ? `<div class="feedback"><span lang="kn">${escape(last.partnerKannada)}</span><br><span class="subtle">${escape(last.partnerEnglish ?? '')}</span></div><button class="link-button" id="listen-partner" type="button">Listen to your partner</button>` : '';
  if (conversation.complete) return `<article class="card">${summary}${partner}<div class="scenario"><p><strong>Conversation complete</strong></p><p>Practice again or try a different topic.</p></div><button class="primary" id="restart-chat" type="button">Practice again</button></article>`;
  return `<article class="card">${summary}
    ${partner}
    <div class="scenario"><p><strong>${escape(drill.question)}</strong></p>${conversation.level < 2 ? `<p class="subtle">Say “${escape(drill.english)}” in Kannada.</p>` : ''}</div>
    ${last ? `<div class="feedback" role="status">${escape(last.feedback)}<br><span class="subtle">${last.mode === 'ai' ? 'AI feedback' : 'Guided feedback'}</span></div>` : ''}
    ${conversation.hint ? `<div class="hint">${strong(drill.kannada, drill.roman)}</div>` : ''}
    <form id="answer" class="answer"><input id="answer-text" maxlength="350" required placeholder="Type Kannada or Roman Kannada" aria-label="Your answer" autocomplete="off"><button class="primary" type="submit">Send</button></form>
    <div class="tools"><button class="quiet" id="hint" type="button">${conversation.hint ? 'Hide hint' : 'Show hint'}</button>${audioTools()}<button class="link-button" id="source-word" data-id="${anchor.id}" type="button">Alar word · <span lang="kn">${escape(anchor.headword)}</span></button></div>
    ${conversation.turns.length ? `<div class="transcript" aria-label="Recent answers">${conversation.turns.slice(-4).map(turn => `<p><strong>You</strong> ${escape(turn.answer)}</p>`).join('')}</div>` : ''}
    ${conversation.index > 0 || conversation.turns.length ? '<button class="link-button" id="restart-chat" type="button">Restart conversation</button>' : ''}</article>`;
}

function answerChoices(word) {
  const distractors = [...new Set(currentBatch().words.map(item => item.meaning))].filter(meaning => meaning !== word.meaning);
  const start = word.id % distractors.length;
  const result = Array.from({ length: 3 }, (_, i) => distractors[(start + i) % distractors.length]);
  result.splice(word.id % 4, 0, word.meaning);
  return result;
}

function renderStudy() {
  if (!state.study) startStudy();
  const index = vocabulary.batches.findIndex(batch => batch.id === state.topic);
  const study = state.study;
  const word = currentWord();
  const select = `<label class="subtle">Batch <select id="batch-select">${vocabulary.batches.map((batch, i) => `<option value="${batch.id}" ${i === index ? 'selected' : ''}>${i + 1} · ${escape(lessons[batch.id].title)}</option>`).join('')}</select></label>`;
  const header = `<header><h2>Meaning check</h2>${select}</header>`;
  if (!word) return `<article class="card">${header}<div class="scenario"><p><strong>${study.ids.length ? `${study.correct} of ${study.ids.length} correct` : 'No words due for review'}</strong></p><p>${study.ids.length ? 'Missed words are available for review.' : 'You can still practice the full batch.'}</p></div><div class="tools"><button class="primary" id="review" type="button">Review due words</button><button class="quiet" id="restart-study" type="button">Practice all 25</button></div></article>`;
  const choices = answerChoices(word);
  const result = study.result;
  return `<article class="card">${header}<progress class="progress" aria-label="Words completed" max="${study.ids.length}" value="${study.index + Number(Boolean(result))}"></progress><p class="subtle">Word ${study.index + 1} of ${study.ids.length}${study.review ? ' · Review' : ''}</p>
    <div class="word">${strong(word.headword, word.roman)}</div><p class="subtle">Choose the English meaning used in this exercise.</p>
    <div class="choices">${choices.map((choice, i) => `<button class="quiet" type="button" data-choice="${i}" ${result ? 'disabled' : ''}>${escape(choice)}</button>`).join('')}</div>
    ${result ? `<div class="feedback" role="status">${result.correct ? 'Correct.' : 'The practice meaning is'} ${escape(word.meaning)}.</div><button class="primary" id="next-word" type="button">${study.index + 1 === study.ids.length ? 'See results' : 'Next word'}</button>` : ''}
    <div class="tools">${audioTools()}<button class="link-button" id="source-word" data-id="${word.id}" type="button">View Alar definition</button>${study.index === 0 && !study.review ? '<button class="link-button" id="review" type="button">Review due words</button>' : ''}</div></article>`;
}

function render() {
  const topic = lessons[state.topic];
  element('tab-chat').setAttribute('aria-pressed', state.tab === 'chat');
  element('tab-words').setAttribute('aria-pressed', state.tab === 'words');
  element('unlock').textContent = state.voice ? 'Voice & AI on' : 'Voice & AI';
  element('page-title').textContent = topic.title;
  element('description').textContent = state.tab === 'chat' ? topic.description : 'Practice 25 Alar words and review the ones you miss.';
  element('context').textContent = state.tab === 'chat' ? 'Conversation practice' : 'Daily words';
  element('hero-icon').textContent = topic.icon;
  element('topics').innerHTML = Object.entries(lessons).map(([key, lesson]) => `<button class="topic" type="button" data-topic="${key}" aria-pressed="${key === state.topic}"><em aria-hidden="true">${lesson.icon}</em>${escape(lesson.title)}</button>`).join('');
  element('content').innerHTML = state.tab === 'chat' ? renderChat() : renderStudy();
  element('content').setAttribute('aria-busy', 'false');
}

async function submitAnswer(answer, speech = false) {
  const current = currentChat();
  const topic = state.topic;
  if (!answer.trim() || current.complete || state.busy) return;
  state.busy = true;
  element('answer')?.querySelectorAll('button,input').forEach(control => { control.disabled = true; });
  status('Checking your answer…');
  const input = { action: 'chat', topic, index: current.index, level: current.level, answer, speech, history: current.turns.map(turn => turn.answer) };
  let result;
  try { result = await request(input); }
  catch {
    result = nextTurn(lessons[topic].drills, current.index, current.level, answer);
    Object.assign(result, { mode: 'guided', feedback: result.accurate ? 'That answer works for this prompt.' : 'Try the model phrase and say it again.' });
  } finally { state.busy = false; }
  state.sequence++;
  current.turns.push({ answer, feedback: result.feedback, mode: result.mode,
    partnerKannada: result.partnerKannada, partnerEnglish: result.partnerEnglish });
  Object.assign(current, { index: result.index, level: result.level, complete: result.complete, hint: !result.accurate });
  state.levels[topic] = result.level;
  remember(localStorage, 'anna-levels', state.levels);
  status(speech ? `Sarvam heard “${answer}”.` : '');
  render();
  element('answer-text')?.focus();
}

async function getProvider() {
  try {
    const result = await request();
    state.providerReady = result.providerReady;
    state.voice = result.unlocked;
  } catch { state.voice = false; }
}

async function openVoice() {
  const box = element('detail-body');
  await getProvider();
  box.innerHTML = `<h2>Voice &amp; AI</h2><p>${state.voice ? 'Sarvam voice and AI feedback are enabled for this tab.' : state.providerReady ? 'Enter the tutor access code to enable Sarvam voice and AI feedback.' : 'Sarvam is not configured here. You can still use guided conversations, daily words, and Alar definitions.'}</p>`;
  if (state.providerReady && !state.voice) box.insertAdjacentHTML('beforeend', '<form class="access-form" id="access-form"><input id="access-code" type="password" maxlength="200" required aria-label="Tutor access code"><button type="submit" class="primary">Unlock</button></form><p class="notice" id="access-status" role="status"></p>');
  if (!detail.open) detail.showModal();
}

async function showSource(id) {
  const box = element('detail-body');
  box.textContent = 'Loading the original Alar definition…';
  if (!detail.open) detail.showModal();
  try {
    const word = await request({ action: 'entry', id });
    if (!detail.open || box.textContent !== 'Loading the original Alar definition…') return;
    box.innerHTML = `<h2 lang="kn">${escape(word.headword)}</h2><p>${escape(word.phone)} · ${escape(word.pos)}</p><p>${escape(word.definition)}</p><p class="subtle">${escape(word.source.name)} by ${escape(word.source.author)} · Entry ${word.id} · Definition ${word.definitionId}</p><a href="https://alar.ink/dictionary/kannada/english/${encodeURIComponent(word.headword)}" target="_blank" rel="noreferrer">Look up this word in Alar ↗</a>`;
  } catch (error) { if (detail.open) box.textContent = error.message; }
}

function currentTarget() {
  return state.tab === 'words' ? currentWord()?.headword : lessons[state.topic].drills[currentChat().index].kannada;
}

async function listen(button, text = currentTarget()) {
  if (!state.voice) return openVoice();
  const context = state.sequence;
  if (!text) return;
  button.disabled = true;
  status('Preparing Kannada audio…');
  try {
    const result = await request({ action: 'speak', text });
    if (context !== state.sequence) return;
    player?.pause();
    player = new Audio(`data:${result.type};base64,${result.audio}`);
    await player.play();
    status('');
  } catch (error) { if (context === state.sequence) status(error.message); }
  finally { button.disabled = false; }
}

async function record() {
  if (recorder?.state === 'recording') return recorder.stop();
  if (!state.voice) return openVoice();
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return status('Microphone recording requires a supported browser on HTTPS or localhost.');
  const button = element('record');
  const context = state.sequence;
  const target = currentTarget();
  let stream;
  button.disabled = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (context !== state.sequence) { stream.getTracks().forEach(track => track.stop()); return; }
    const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(type => MediaRecorder.isTypeSupported(type));
    recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
    const chunks = [];
    let timer;
    recorder.addEventListener('dataavailable', event => chunks.push(event.data));
    recorder.addEventListener('stop', async () => {
      clearTimeout(timer);
      const type = recorder.mimeType.split(';')[0];
      recorder = null;
      stream.getTracks().forEach(track => track.stop());
      button.textContent = 'Speak';
      button.disabled = true;
      status('Transcribing your recording…');
      try {
        const blob = new Blob(chunks, { type });
        if (!blob.size || blob.size > 1_500_000) throw Error('Try a short recording under 1.5 MB.');
        const encoded = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(',')[1]);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        const result = await request({ action: 'transcribe', audio: encoded, type, target });
        if (context !== state.sequence) return;
        if (state.tab === 'chat') {
          element('answer-text').value = result.transcript;
          status(`Sarvam heard “${result.transcript}”. Review the transcript, then select Send.`);
          element('answer-text').dataset.speech = 'true';
        } else status(`Sarvam heard “${result.transcript}”. ${result.matchesTarget ? 'This matches the target word.' : 'Try listening and saying it again.'} This is a transcription check.`);
      } catch (error) { if (context === state.sequence) status(error.message); }
      finally { button.disabled = false; }
    }, { once: true });
    recorder.start();
    timer = setTimeout(() => { if (recorder?.state === 'recording') recorder.stop(); }, 12000);
    button.textContent = 'Stop recording';
    status('Recording. Stop when you finish speaking.');
  } catch (error) { stream?.getTracks().forEach(track => track.stop()); recorder = null; status(`Microphone unavailable. ${error.message}`); }
  finally { button.disabled = false; }
}

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled || !vocabulary) return;
  if (button.dataset.topic) return setTopic(button.dataset.topic);
  if (['tab-chat', 'tab-words'].includes(button.id) && !state.busy && !recorder) {
    state.tab = button.id === 'tab-chat' ? 'chat' : 'words';
    state.sequence++; status(''); render();
  }
  if (button.id === 'unlock') void openVoice();
  if (button.id === 'source-word') void showSource(Number(button.dataset.id));
  if (button.id === 'listen') void listen(button);
  if (button.id === 'listen-partner') void listen(button, currentChat().turns.at(-1)?.partnerKannada);
  if (button.id === 'record') void record();
  if (state.busy || recorder) return;
  if (button.id === 'hint') { currentChat().hint = !currentChat().hint; render(); element('hint').focus(); }
  if (button.id === 'restart-chat') { delete state.conversation[state.topic]; state.sequence++; status(''); render(); }
  if (['review', 'restart-study'].includes(button.id)) { startStudy(button.id === 'review'); state.sequence++; status(''); render(); }
  if (button.id === 'next-word') { state.study.index++; state.study.result = null; state.sequence++; status(''); render(); }
  if (button.dataset.choice !== undefined && !state.study.result) {
    const word = currentWord();
    const correct = answerChoices(word)[Number(button.dataset.choice)] === word.meaning;
    state.study.result = { correct };
    state.study.correct += Number(correct);
    state.progress = updateWord(state.progress, word.id, correct);
    remember(localStorage, 'anna-progress', state.progress);
    render();
    element('next-word').focus();
  }
});

document.addEventListener('change', event => { if (event.target.id === 'batch-select') setTopic(event.target.value); });
document.addEventListener('submit', async event => {
  if (event.target.id === 'answer') {
    event.preventDefault();
    const input = element('answer-text');
    await submitAnswer(input.value, input.dataset.speech === 'true');
  }
  if (event.target.id === 'access-form') {
    event.preventDefault();
    const code = element('access-code');
    state.access = code.value;
    await getProvider();
    if (state.voice) {
      remember(sessionStorage, 'anna-access', state.access);
      detail.close();
      render();
      status('Voice and AI feedback are enabled for this tab.');
    } else {
      state.access = '';
      code.value = '';
      element('access-status').textContent = 'That access code did not unlock voice and AI.';
      code.focus();
    }
  }
});

try {
  const response = await fetch('/vocabulary.json');
  if (!response.ok) throw Error('Vocabulary could not be loaded.');
  vocabulary = await response.json();
  await getProvider();
  render();
} catch (error) { element('content').setAttribute('aria-busy', 'false'); element('content').textContent = error.message; }
