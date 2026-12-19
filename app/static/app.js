/* Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md. */
'use strict';
// Thiran AI - the chat page. Plain JavaScript, no libraries, works offline.

const $ = (sel) => document.querySelector(sel);
const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem('makerai.' + key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('makerai.' + key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
  },
};

const state = {
  code: store.get('code', ''),
  settings: Object.assign(
    { area: 'arduino', level: 'beginner', setup: 'simulator', board: 'arduino:avr:uno', about: '', guide: true, autoCheck: true, think: false, planFirst: false, saveOnLaptop: true },
    store.get('settings', {})),
  messages: store.get('messages', []),
  quotes: [],  // lines picked with Reply, waiting above the message box: [{ text, from: message id }]
  pick: store.get('pick', null),  // this chat's learning area: 'auto' (decided from each question) or an area key picked by hand
  boardNow: store.get('boardNow', ''),  // a board chosen in Settings for this chat, until its next question
  chatId: store.get('chatId', ''),
  status: null,
  busy: false,
  abort: null,
  pendingImage: null,
  pollTimer: null,
};

// Before "Automatic" (Dec 2026) one area was set for every chat: the chat open at the update keeps a non-Arduino one.
if (state.pick === null) state.pick = state.messages.length && state.settings.area && state.settings.area !== 'arduino' ? state.settings.area : 'auto';
// The Arduino board the learner chose in Settings (kept apart from the board of a Pi or ESP32 chat).
if (!state.settings.arduinoBoard) state.settings.arduinoBoard = /^arduino:avr:/.test(state.settings.board) ? state.settings.board : 'arduino:avr:uno';

const MAX_FIX_ROUNDS = 2;
const touch = matchMedia('(pointer: coarse)').matches;
let idCounter = 0;
const uid = () => Date.now().toString(36) + (idCounter++).toString(36);

// ---------------------------------------------------------------- server calls

async function api(path, body) {
  const opts = { method: body ? 'POST' : 'GET', headers: { 'X-Access-Code': state.code } };
  if (body) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  if (res.status === 403) {
    showLock('Please enter the access code again.');
    throw new Error('locked');
  }
  return res;
}

// Improve Thiran is for the people who build Thiran: the download switches it off (server.py improve_on), and
// then its button, page, live log and banners stay hidden (owner, 2026-10-12).
const improveOn = () => !(state.status && state.status.improve === false);

async function refreshStatus() {
  clearTimeout(state.pollTimer);
  try {
    const res = await api('/api/status');
    state.status = await res.json();
    renderStatus();
    // The Improve Thiran button and the banner show new rules and a running night shift: look every 5 minutes,
    // every minute while a night shift runs.
    const every = state.night && state.night.running ? 60000 : 300000;
    if (!state.badgeAt || Date.now() - state.badgeAt > every) {
      state.badgeAt = Date.now();
      checkLessonsBadge();
    } else {
      updateBanner();
    }
  } catch (e) {
    if (e.message === 'locked') return;
    setChip('error', 'Laptop not reachable');
  }
  const s = state.status && state.status.engine.state;
  state.pollTimer = setTimeout(refreshStatus, s === 'loading' ? 500 : 10000);
}

// ---------------------------------------------------------------- lock screen

function showLock(message) {
  $('#app').hidden = true;
  $('#lock').hidden = false;
  $('#lockMsg').textContent = message || '';
  $('#lockInput').value = '';
  setTimeout(() => $('#lockInput').focus(), 50);
}

async function unlock(event) {
  event.preventDefault();
  const code = $('#lockInput').value.trim();
  if (!code) return;
  try {
    const res = await fetch('/api/auth', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
    });
    const data = await res.json();
    if (!res.ok) { $('#lockMsg').textContent = data.error || 'Wrong code.'; return; }
    state.code = code;
    store.set('code', code);
    showApp();
  } catch {
    $('#lockMsg').textContent = 'Cannot reach the laptop. Is Thiran AI running?';
  }
}

async function showApp() {
  $('#lock').hidden = true;
  $('#app').hidden = false;
  refreshStatus();
  if (state.freshDone) syncChat();
  else await startFresh();
  renderAll();
}

// Every new start opens on the new-chat page (owner, 2026-10-03); the chat from last time waits under Recent chats,
// and Back leads to it. Only once it is safely saved on the laptop: with "Save chats on this laptop" off it has
// nowhere else to live, so it stays on screen instead of being thrown away. Unlocking later is not a new start.
async function startFresh() {
  state.freshDone = true;
  if (!state.messages.length || !(await flushSync())) return;
  state.messages = [];
  clearNext();
  clearPrediction();
  state.chatId = uid();
  store.set('chatId', state.chatId);
  state.pick = 'auto'; store.set('pick', 'auto');
  state.boardNow = ''; store.set('boardNow', '');
  store.set('messages', []);
  renderLearning();
  navNote();
}

// ---------------------------------------------------------------- status + models

// Thiran's status in the top bar (owner, 2026-10-30, reports/bot-face-final-2026-10-26): the face in face.js. While the AI loads,
// today's line fills; when it is full it swells into the orb and the face opens. Online: green dot, the black area follows the
// mouse, the eyes dart and it blinks. Thinking (an answer is coming): the head circles and a ring breathes behind it, and when
// the answer is done it gives a happy flick. Stopped: the eyes shut and the face turns grey, red dot. A problem: the sorry face.
// The words stay short so the button keeps one size; the details are in its tooltip. kind: ready | loading | error | '' (stopped).
const orbView = { engine: '', about: '', woke: false, waking: false };
const orbFace = { f: null, now: 'loading', want: 'loading', moving: false, p: 0 };  // p: how full the line is, 0 to 1

function setChip(kind, text, progress) {
  if (kind === 'loading' && orbView.engine !== 'loading') orbView.woke = false;  // a new load: wake up again after it
  orbView.engine = kind;
  orbView.about = text;
  if (kind === 'loading') orbFace.p = (progress || 0) / 100;
  if (kind === 'ready' && $('#loadingScreen').hidden) orbWake();
  paintOrb();
}

function paintOrb() {
  const ready = orbView.engine === 'ready';
  const s = orbView.waking || orbView.engine === 'loading' ? 'loading' : ready ? (state.busy ? 'thinking' : 'ready') : 'stopped';
  $('#orb').dataset.state = s;
  const name = (currentModel() || {}).name || 'Thiran';  // Thiran, or Thiran Lite
  const word = s === 'thinking' ? 'Thinking…' : orbView.engine === 'error' ? 'Problem' : s === 'stopped' ? 'Stopped' : name;
  $('#modelName').textContent = word;
  $('#modelBtn').title = `${orbView.about} · About the AI`;
  const said = String(orbView.about || name);
  $('#modelBtn').setAttribute('aria-label', `${said.startsWith(name) ? said : `${name}: ${said}`}. About the AI`);
  orbFace.want = s === 'stopped' && orbView.engine === 'error' ? 'problem' : s;
  orbMove();
}

// One move at a time: the state can change while a move plays, so each step looks at what is wanted by then.
async function orbMove() {
  const { f } = orbFace;
  if (!f || orbFace.moving) return;
  orbFace.moving = true;
  while (orbFace.now !== orbFace.want) {
    const { now, want } = orbFace;
    if (now === 'thinking') {
      await f.thinkEnd();
      orbFace.now = 'ready';
      if (orbFace.want === 'ready') await f.flick();
    } else if (now === 'problem') {
      await f.to('rest', 240);
      f.busy = false;
      orbFace.now = 'ready';
    } else if (now === 'loading') {  // the full line turns into the face
      f.load(1);
      await ThiranFace.wait(260);
      await f.play('wake');
      f.busy = false;
      orbFace.now = 'ready';
    } else if (now === 'stopped' || want === 'loading') {  // the face melts back into the empty line
      f.busy = true;
      await f.play('sink');
      orbFace.now = 'loading';
    } else if (want === 'thinking') {
      f.think();
      orbFace.now = 'thinking';
    } else if (want === 'problem') {
      f.busy = true;
      await f.oops();
      orbFace.now = 'problem';
    } else {
      f.busy = true;
      f.lookAt(0, 0, 140);
      await f.to('rest', 160);
      await f.play('stop');
      orbFace.now = 'stopped';
    }
  }
  if (orbFace.now === 'loading') f.load(orbFace.p);
  orbFace.moving = false;
}

// The loading screen hides the real loading, so once it has gone the line fills quickly (about a second) and swells
// into the orb: the learner always sees Thiran wake up (owner, 2026-10-03).
function orbWake() {
  if (orbView.woke) return;
  if ($('#app').hidden) { setTimeout(orbWake, 500); return; }  // locked: wait until the app shows
  orbView.woke = true;
  orbView.waking = true;
  orbFace.p = 0;
  paintOrb();
  const fill = setInterval(() => {
    orbFace.p = Math.min(1, orbFace.p + .1);
    if (orbFace.f && orbFace.now === 'loading' && !orbFace.moving) orbFace.f.load(orbFace.p);
    if (orbFace.p < 1) return;
    clearInterval(fill);
    setTimeout(() => { orbView.waking = false; paintOrb(); }, 150);
  }, 80);
}

// The face follows the mouse; it blinks, glances and darts its eyes by itself (face.js).
function wireOrb() {
  const orb = $('#orb'), f = new ThiranFace($('#orbFace'), { size: 24 });
  orbFace.f = f;
  f.busy = true;
  f.load(orbFace.p);
  f.lifeOn();
  window.addEventListener('pointermove', (e) => {
    if (orb.dataset.state === 'ready' && !f.busy && !f.seq && f.mode === 'face') f.follow(e.clientX, e.clientY, orb.getBoundingClientRect());
  }, { passive: true });
  orbMove();
}

// The start-up loading screen fills the window while Thiran's brain loads, then fades into the chat.
// ---------------------------------------------------------------- start-up loading screen
// The ring follows the engine's real loading steps (engine.py sends 0-99 while loading); the shown number glides
// towards that value between status checks. Around the circle (design/previews/step6-loading-details.html):
// 100 ticks, Leonardo's scale, his construction lines, and our circuit (cell, resistor, LED, diode) whose wire fills
// with current; at 100% the LED lights, then the screen fades into the chat.

const LD = { cx: 14114, cy: 13174, r: 12376, wire: 17400 };  // Leonardo's circle, in the drawing's own units
// Each part sits on the wire, turned so the current flows the way the ring fills (clockwise); the LED's light arrows
// point outwards. vb = the part of the symbol shown (the cell-and-battery sheet is cropped to its cell); full = the
// symbol's own box.
const LD_PARTS = [
  { id: 'sym-cell-battery', at: 45, turn: 225, w: 3300, vb: [-10, -4, 193, 108], full: [-10, -10, 193, 224.8] },
  { id: 'sym-resistor', at: 135, turn: -45, w: 3600, vb: [6.4, 6.4, 67.2, 17.2] },
  { id: 'sym-led', at: 225, turn: 225, w: 3400, vb: [-8.3, 0, 222.8, 190.6], full: [-8.3, -8.7, 222.8, 154.6], led: true },
  { id: 'sym-diode', at: 315, turn: 315, w: 3000, vb: [-6.5, -6.5, 178.1, 83.1] },
];
const loadingView = { art: null, target: 0, shown: 0, done: false, last: 0, frame: 0 };

function svgEl(tag, attrs, parent) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(el);
  return el;
}

// A point on a circle round Leonardo's centre; 0 degrees is the top, counting clockwise.
const ldAt = (deg, radius) => [LD.cx + radius * Math.sin(deg * Math.PI / 180), LD.cy - radius * Math.cos(deg * Math.PI / 180)];

function buildLoadingArt() {
  const ticks = [];
  for (let i = 0; i < 100; i++) {
    const long = i % 10 === 0, a = ldAt(i * 3.6, LD.r + 300), b = ldAt(i * 3.6, LD.r + (long ? 950 : 650));
    ticks.push(svgEl('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: long ? 'long' : '' }, $('#ldTicks')));
  }

  // Leonardo's scale: 24 palms make a man; every 4th palm is a foot; the first palm shows its 4 fingers.
  const scale = $('#ldScale'), x0 = LD.cx - 8000, palm = 16000 / 24, y = 31900;
  svgEl('line', { x1: x0, y1: y, x2: x0 + 16000, y2: y }, scale);
  for (let i = 0; i <= 24; i++) svgEl('line', { x1: x0 + i * palm, y1: y, x2: x0 + i * palm, y2: y - (i % 4 ? 300 : 560) }, scale);
  for (let i = 1; i < 4; i++) svgEl('line', { x1: x0 + i * palm / 4, y1: y, x2: x0 + i * palm / 4, y2: y - 160 }, scale);
  svgEl('text', { transform: `translate(${LD.cx} ${y + 900}) scale(-1 1)` }, scale).textContent =
    '4 diti fa 1 palmo · 4 palmi fa 1 piede · 24 palmi fa 1 homo';

  // His construction lines: the cross through the centre, the square's diagonals, a compass mark.
  const con = $('#ldConstruct');
  svgEl('line', { x1: LD.cx - LD.wire, y1: LD.cy, x2: LD.cx + LD.wire, y2: LD.cy }, con);
  svgEl('line', { x1: LD.cx, y1: LD.cy - LD.r - 1200, x2: LD.cx, y2: LD.cy + LD.r + 1200 }, con);
  svgEl('line', { x1: 3901, y1: 5065, x2: 24261, y2: 25507 }, con);
  svgEl('line', { x1: 24261, y1: 5065, x2: 3901, y2: 25507 }, con);
  svgEl('circle', { cx: LD.cx, cy: LD.cy, r: 420 }, con);

  const parts = LD_PARTS.map((p) => {
    const [x, y2] = ldAt(p.at, LD.wire), h = p.w * p.vb[3] / p.vb[2], full = p.full || p.vb;
    const g = svgEl('g', { class: 'ld-part', transform: `translate(${x} ${y2}) rotate(${p.turn})` }, $('#ldCircuit'));
    svgEl('rect', { x: -p.w / 2, y: -h / 2, width: p.w, height: h }, g);
    const box = svgEl('svg', { x: -p.w / 2, y: -h / 2, width: p.w, height: h, viewBox: p.vb.join(' ') }, g);
    svgEl('use', { href: '/symbols/symbols.svg#' + p.id, x: full[0], y: full[1], width: full[2], height: full[3] }, box);
    return { ...p, g };
  });
  return { ticks, parts, whole: -1 };
}

function drawLoading(p) {
  const art = loadingView.art;
  $('#ldRing').style.strokeDashoffset = 100 - p;
  $('#ldWireLive').style.strokeDashoffset = 100 - p;
  const [x, y] = ldAt(p * 3.6, LD.r + 1750), pct = $('#ldPct');
  pct.setAttribute('x', x);
  pct.setAttribute('y', y);
  const whole = Math.floor(p);
  if (whole === art.whole) return;
  art.whole = whole;
  pct.textContent = whole + '%';
  art.ticks.forEach((t, i) => t.classList.toggle('on', whole > 0 && i <= whole));
  art.parts.forEach((part) => {
    part.g.classList.toggle('on', p >= part.at / 3.6);
    part.g.classList.toggle('lit', !!part.led && p >= 100);
  });
}

function loadingFrame(now) {
  const v = loadingView, dt = Math.min(0.1, (now - (v.last || now)) / 1000);
  v.last = now;
  // Glide: about half a second behind the engine while loading, quicker for the last step to 100%.
  v.shown += (v.target - v.shown) * (1 - Math.exp(-dt / (v.done ? 0.15 : 0.5)));
  if (v.done && 100 - v.shown < 0.3) v.shown = 100;
  drawLoading(v.shown);
  if (v.done && v.shown >= 100) {
    v.frame = 0;
    setTimeout(hideLoadingScreen, 350);  // a moment for the lit LED
    return;
  }
  v.frame = requestAnimationFrame(loadingFrame);
}

function hideLoadingScreen() {
  const box = $('#loadingScreen');
  if (!loadingView.done || box.hidden || box.classList.contains('leaving')) return;  // loading may have started again
  box.classList.add('leaving');
  setTimeout(() => {
    if (!loadingView.done) return;  // loading started again meanwhile
    box.hidden = true;
    box.classList.remove('leaving');
    Object.assign(loadingView, { shown: 0, target: 0, done: false, last: 0 });
    if (orbView.engine === 'ready') orbWake();  // now the learner can see the orb wake up
  }, 650);
}

// engineState: loading | ready | error | stopped; progress: 0-99 while loading.
function updateLoadingScreen(engineState, progress) {
  const box = $('#loadingScreen'), v = loadingView;
  if (engineState === 'loading') {
    if (!v.art) v.art = buildLoadingArt();
    if (box.hidden || v.done) Object.assign(v, { shown: 0, target: 0, done: false, last: 0 });  // a new load starts at 0
    box.hidden = false;
    box.classList.remove('leaving');
    v.target = Math.max(v.target, progress || 0);
  } else if (!box.hidden && !v.done) {
    v.done = true;
    if (engineState !== 'ready') { hideLoadingScreen(); return; }  // a problem: no fake 100%
    v.target = 100;
  }
  if (!box.hidden && !v.frame) v.frame = requestAnimationFrame(loadingFrame);
}

function renderStatus() {
  document.body.classList.toggle('no-improve', !improveOn());
  document.body.classList.toggle('reports', !!reportsTo());  // the feedback buttons (feedback to Thiran's maker)
  document.querySelectorAll('.fb-to').forEach((el) => { el.textContent = reportsTo(); });
  if (!improveOn() && state.view === 'improve') showView('chat');
  const st = state.status;
  const model = st.models.find((m) => m.key === st.engine.model);
  const name = model ? model.name : 'No model';
  if (st.engine.state === 'ready') setChip('ready', name);
  else if (st.engine.state === 'loading') setChip('loading', name + ' (loading…)', st.engine.progress);
  else if (st.engine.state === 'error') setChip('error', name + ': problem');
  else setChip('', 'Stopped');
  updateLoadingScreen(st.engine.state, st.engine.progress);
  renderAreaSwitch();

  const board = st.boards.find((b) => b.fqbn === state.settings.board) || st.boards[0];
  if (board && board.fqbn !== state.settings.board) { state.settings.board = board.fqbn; saveSettings(); }
  if ($('#modelSheet').open) renderModelList();
}

function renderModelList() {
  const st = state.status;
  const list = $('#modelList');
  // With one AI (Thiran) this sheet is an "About" card; with several it is a picker.
  const single = st.models.length === 1;
  $('#modelSheet h3').textContent = single ? 'About ' + st.models[0].name : 'Choose the AI brain';
  $('#modelSheet .sheet-note').textContent = single
    ? 'Everything runs offline on this laptop. Nothing you type or show it is sent to the internet.'
    : 'Only one fits on the graphics card at a time. Switching takes about 10 seconds.';
  list.innerHTML = '';
  for (const m of st.models) {
    const current = m.key === st.engine.model;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'model-option' + (current ? ' current' : '');
    const label = current ? { ready: 'In use', loading: 'Loading…', error: 'Problem', stopped: 'Stopped' }[st.engine.state] : '';
    b.innerHTML = `<strong>${esc(m.name)}${label ? ` <small>· ${label}</small>` : ''}</strong><span>${esc(m.about)}</span>`;
    b.addEventListener('click', () => switchModel(m.key));
    list.append(b);
  }
  if (st.engine.state === 'error' && st.engine.error) {
    const p = document.createElement('p');
    p.className = 'error';
    p.textContent = st.engine.error;
    list.append(p);
  }
}

async function switchModel(key) {
  if (state.busy) { toast('Wait until the current answer is finished.'); return; }
  try {
    const res = await api('/api/switch', { model: key });
    state.status = await res.json();
    renderStatus();
    refreshStatus();
  } catch (e) {
    if (e.message !== 'locked') toast('Could not switch: ' + e.message);
  }
}

// ---------------------------------------------------------------- sending messages

function history(exclude) {
  return state.messages
    .filter((m) => m !== exclude && !m.error && (m.text || m.image || quotesOf(m).length))
    .map((m) => ({ role: m.role, text: quotedText(m), image: m.image || null }));
}

// The learner's likely next message, as the grey placeholder of the empty message box: Tab or the right arrow takes it
// (owner's wish, 2026-10-11, like Claude's prompt suggestions; no chips). A cut-off answer gets the obvious one at once;
// otherwise Thiran predicts it from the chat (/api/predict). Also while Think harder is on: the guess itself is always
// asked without thinking (full Thiran: about 4 s the first time, 0.3 s after; owner's report, 12 Oct 2026).
const predict = { ctrl: null, text: '', shown: null };

// Each guess and what became of it is kept on this laptop (server.py GUESS_RESULTS), so the guesses get better:
// taken (sent as guessed after Tab), changed (Tab, then edited) or not taken. Only for the learner's own messages.
function noteGuess(sent) {
  const g = predict.shown;
  predict.shown = null;
  if (!g || !state.chatId || g.chat !== state.chatId) return;
  const result = !g.tabbed ? 'not taken' : sent === g.guess ? 'taken' : 'changed';
  api('/api/guess', { chat: g.chat, after: g.after, guess: g.guess, result, level: state.settings.level,
    board: chatNow().board, area: chatNow().area }).catch(() => {});
}

function showPrediction(text) {
  predict.text = state.quotes.length ? '' : text || '';  // while lines wait for their replies, no guess
  paintPlaceholder();
}

function clearPrediction() {
  if (predict.ctrl) predict.ctrl.abort();
  predict.ctrl = null;
  predict.shown = null;
  if (predict.text) showPrediction('');
}

function offerGuess(text, after) {
  showPrediction(text);
  predict.shown = text && !state.quotes.length ? { guess: text, after: after.id, chat: state.chatId, tabbed: false } : null;
}

async function predictNext() {
  clearPrediction();
  const last = state.messages[state.messages.length - 1];
  if (!last || last.role !== 'assistant' || last.error || last.stopped || state.busy || $('#input').value || state.quotes.length) return;
  if (last.cutOff) { offerGuess('Continue where you stopped', last); return; }
  const ctrl = new AbortController();
  predict.ctrl = ctrl;
  try {
    const res = await fetch('/api/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Access-Code': state.code },
      body: JSON.stringify({ messages: history(), level: state.settings.level, setup: state.settings.setup,
        board: last.board || chatNow().board, about: state.settings.about, area: last.area || chatNow().area, guide: state.settings.guide, plan_first: !!last.planFirst,
        think: false }),
      signal: ctrl.signal,
    });
    const data = await res.json();
    if (predict.ctrl === ctrl && !state.busy && !$('#input').value && state.messages[state.messages.length - 1] === last) {
      offerGuess(data.text, last);
    }
  } catch { /* no prediction this time */ }
  if (predict.ctrl === ctrl) predict.ctrl = null;
}

async function send(text, extra = {}) {
  text = (text || '').trim();
  const image = extra.image || null;
  const quoted = (extra.quotes || []).some((q) => q.reply || q.text);
  if (state.busy || (!text && !image && !quoted)) return;
  const engine = state.status && state.status.engine;
  if (!engine || engine.state !== 'ready') {
    toast(engine && engine.state === 'loading' ? 'The AI is still loading. Try again in a few seconds.' : engine && engine.state === 'error' ? "Thiran's brain did not start. The red note at the top says what to do." : 'The AI is not ready.');
    return;
  }

  noteGuess(text);
  clearPrediction();
  const planOnce = state.planOnce;
  state.planOnce = false;
  const user = { id: uid(), role: 'user', text };
  if (image) user.image = image;
  if (extra.quotes && extra.quotes.length) user.quotes = extra.quotes.map((q) => ({ text: q.text, from: q.from, reply: q.reply || '' }));
  if (extra.sentQuotes) clearQuotes();
  if (extra.onSent) extra.onSent();  // only now is the message really going out
  state.askNote = '';  // "What should change?" is for the next message only
  paintPlaceholder();
  const where = areaFor(ownWords(user));  // decided once per message: Automatic follows the question, a hand pick stays
  user.pick = state.pick; user.area = where.area; user.board = where.board;
  state.boardNow = ''; store.set('boardNow', '');
  const bot = { id: uid(), role: 'assistant', text: '', thinking: '', checks: [], fixRound: 0, streaming: true };
  // "Just show me the full code, no blanks": that answer comes without boxes.
  if (state.settings.guide && FULL_ASK.test(text)) bot.full = true;
  else if (state.settings.guide) bot.guided = true;
  bot.board = where.board; // the picture, Lab and code checks follow the board this answer was written for
  bot.area = where.area;
  const planning = extra.planFirst !== undefined ? extra.planFirst : state.settings.planFirst || planOnce;  // Rethink and Edit keep the old answer's way
  if (planning && !user.quotes) bot.planFirst = true;  // asked for as planning (a reply to lines never is)
  const before = state.messages[state.messages.length - 1];  // its planning buttons go: they show under the last answer only
  state.messages.push(user, bot);
  if (before && before.planFirst) paint(before);
  renderAreaSwitch();
  appendMessage(user);
  appendMessage(bot);
  repaintChain(bot);  // an answer before it no longer shows the circuit worked out from its sketch while this one comes
  scrollToBottom(true);

  await askThiran(bot, history(bot), true);
  paint(bot);
  save();
  // No check rounds for a declined request: they would ask the AI for the code it rightly did not give.
  // Nor for a planning answer without a sketch: a planning reply ("I want to make…") must not start a hidden "no sketch" round.
  if (!bot.error && !bot.stopped && !bot.declined && (!bot.planFirst || hasCode(bot.text)) && state.settings.autoCheck) await checkCode(bot);
  if (!bot.planFirst) noteFixedMistake(bot);
  repaintChain(bot);
  predictNext();  // the learner's question and all its corrections are done
}

// One answer from Thiran, streamed into bot: a message in the chat, or a correction nobody sees until it is ready.
// learner: a question the learner typed (counts for "Your learning"), not a correction.
async function askThiran(bot, messages, learner) {
  state.busy = true;
  updateComposer();
  paintOrb();
  const controller = new AbortController();
  state.abort = controller;
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Access-Code': state.code },
      body: JSON.stringify({
        messages,
        level: state.settings.level,
        setup: state.settings.setup,
        board: bot.board || state.settings.board,
        about: state.settings.about,
        area: bot.area || state.settings.area,
        guide: state.settings.guide,
        think: state.settings.think && !bot.planFirst,  // planning answers never think
        plan_first: !!bot.planFirst,
        learner,
      }),
      signal: controller.signal,
    });
    if (res.status === 403) { showLock('Please enter the access code again.'); throw new Error('locked'); }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Error ' + res.status);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) handleEvent(bot, JSON.parse(line));
      }
    }
    if (!bot.text && !bot.error) bot.error = 'The AI sent an empty answer. Try asking again.';
  } catch (e) {
    if (e.name === 'AbortError') bot.stopped = true;
    else if (e.message !== 'locked') bot.error = friendlyError(e);
  } finally {
    state.busy = false;
    state.abort = null;
    delete bot.streaming;
    updateComposer();
    paintOrb();
    if (!bot.error && !bot.stopped) askStarSoon(1500);  // a star on GitHub, once
  }
}

// A real mistake, caught and fixed (owner, 2026-10-12): when a corrected answer passes the app's checks, the practice
// library on this laptop keeps the learner's question (with the chat before it), the wrong answer with the check
// report, and the corrected answer, so Thiran practises it while the laptop rests. Nothing else from the chat is
// kept, nothing leaves the laptop, and deleting the chat deletes it (server.py _chat_mistake).
function noteFixedMistake(bot) {
  const fix = (bot.fixes || []).find((f) => f.applied);
  const all = state.messages;
  if (!fix || bot.error || bot.stopped || all[all.length - 1] !== bot || !state.chatId) return;  // a new question came
  const checks = Object.values(bot.checks || {});
  if (checks.some((c) => !['ok', 'other'].includes(c.state)) || !(fix.kind === 'plan' || checks.some((c) => c.state === 'ok'))) return;
  let q = all.indexOf(bot);
  while (q > 0 && !(all[q].role === 'user' && !all[q].kind)) q--;
  const question = all[q];
  if (!question || question.role !== 'user' || question.image || !quotedText(question)) return;  // a photo is not kept
  const before = [];  // the chat as the learner saw it: their messages and each question's last answer
  for (const x of all.slice(0, q)) {
    if (x.role === 'user' && !x.kind) before.push({ role: 'user', text: quotedText(x) || '' });
    else if (x.role === 'assistant' && x.text && !x.error) {
      if (before.length && before[before.length - 1].role === 'assistant') before[before.length - 1].text = x.text;
      else before.push({ role: 'assistant', text: x.text });
    }
  }
  api('/api/chat-mistake', { chat: state.chatId, question: quotedText(question), history: before.slice(-6), wrong: fix.before,
    report: fix.report, fixed: bot.text, level: state.settings.level, board: bot.board || chatNow().board,
    area: bot.area || chatNow().area }).catch(() => {});  // an older Thiran AI without the library: nothing is kept
}

// One question's answers: the AI's answer and the correction rounds after it, up to the learner's next message.
function chainOf(m) {
  const all = state.messages;
  const learner = (x) => x.role === 'user' && !x.kind;
  let a = all.indexOf(m);
  let b = a;
  while (a > 0 && !learner(all[a - 1])) a--;
  while (b + 1 < all.length && !learner(all[b + 1])) b++;
  return all.slice(a, b + 1).filter((x) => x.role === 'assistant');
}

function repaintChain(m) {
  for (const x of chainOf(m)) if (x !== m) paint(x);
}

// The server's notes to the AI ("[Note from the app ...]", "[Facts from the app ...]") are never shown, even when the AI
// copies one into its answer (Thiran Lite did, 2026-10-05). Each note ends with ".]".
const APP_NOTE = /\[(?:Note|Facts) from the app[\s\S]*?\.\]\s*/g;

function handleEvent(bot, ev) {
  if (ev.type === 'text') bot.text = (bot.text + ev.text).replace(APP_NOTE, '');
  else if (ev.type === 'thinking') bot.thinking += ev.text;
  else if (ev.type === 'error') bot.error = ev.message;
  else if (ev.type === 'done') {
    bot.meta = { model: ev.model, speed: ev.speed, seconds: ev.seconds };
    if (ev.finish === 'length') bot.cutOff = true;
    if (ev.declined) bot.declined = true;  // a request to build something that can hurt people (server.py HARMFUL)
    // The answer is ready while the learner works in another window: the app window blinks its taskbar button.
    if (desk.api && desk.api.flash && (document.hidden || !document.hasFocus())) desk.api.flash();
  }
  schedulePaint(bot);
}

function friendlyError(e) {
  if (e instanceof TypeError) {
    // In the laptop's own window there is no network to check; on a phone there is.
    return ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
      ? 'Lost the connection to Thiran AI. Check that it is still open, then try again.'
      : 'Lost the connection to the laptop. Check that Thiran AI is still running and you are on the same network.';
  }
  return e.message;
}

// ---------------------------------------------------------------- compile check + self-fix

function findSketches(text) {
  // Find complete Arduino sketches (they have both setup() and loop()) in fenced code blocks.
  const out = [];
  const re = /^[ \t]*```\s*([\w+#-]*)[^\n]*\n([\s\S]*?)^[ \t]*```/gm;
  let m;
  let index = 0;
  while ((m = re.exec(text))) {
    const lang = m[1].toLowerCase();
    const code = m[2];
    if (['', 'cpp', 'c++', 'c', 'arduino', 'ino'].includes(lang) &&
        /\bvoid\s+setup\s*\(/.test(code) && /\bvoid\s+loop\s*\(/.test(code)) {
      out.push({ index, code });
    }
    index++;
  }
  return out;
}

// Code written for a board the app cannot compile for yet. Checking it as Uno code would give false
// errors, and the AI would then "fix" good code into Uno code.
const OTHER_BOARDS = [
  ['an ESP8266', /#include\s*<ESP8266\w*\.h>/],
  ['a Raspberry Pi Pico', /#include\s*["<](pico|hardware)\//],
];
const otherBoard = (code) => (OTHER_BOARDS.find(([, re]) => re.test(code)) || [null])[0];
// Code only an ESP32 runs (same as ESP32_CODE in server.py): compiled for the ESP32 even when Settings names an
// Arduino board, because the learner asked for an ESP32. The Lab and the circuit picture show an Uno, so not for it.
const ESP32_CODE = /#include\s*<(WiFi|WiFiClient|WiFiUdp|WebServer|BluetoothSerial|BLEDevice|Preferences|ESPmDNS|HTTPClient|AsyncTCP|ESPAsyncWebServer|esp_\w+)\.h>|\bledc(Setup|Attach\w*|Write)\s*\(|\besp_(deep_sleep|now|sleep)\w*|\bESP\.\w+\(|\bGPIO_NUM_\d+/;
const notForLab = (code) => !!otherBoard(code) || ESP32_CODE.test(code);
// The board to compile a sketch for, or null when Thiran cannot check it (the server says which boards it compiles).
function compileBoardFor(code, chosen) {
  if (otherBoard(code)) return null;
  const board = ESP32_CODE.test(code) ? 'esp32' : chosen;
  const info = boardInfo(board);
  return info && info.compile ? board : null;
}

// Python / MicroPython programs (Raspberry Pi area): same block numbering as findSketches.
function findPython(text) {
  const out = [];
  const re = /^[ \t]*```\s*([\w+#-]*)[^\n]*\n([\s\S]*?)^[ \t]*```/gm;
  let m;
  let index = 0;
  while ((m = re.exec(text))) {
    if (['python', 'py', 'python3', 'micropython'].includes(m[1].toLowerCase()) && m[2].trim().split('\n').length >= 3) {
      out.push({ index, code: m[2] });
    }
    index++;
  }
  return out;
}

// Grammar check of Python code (the app parses it, never runs it): what needs correcting, or null.
async function checkPython(bot) {
  const programs = findPython(bot.text).slice(-3);
  if (!programs.length) return false;
  let bad = null;
  for (const p of programs) {
    try {
      const res = await api('/api/check-python', { code: p.code });
      if (!res.ok) continue; // an older Thiran AI without the Python check: skip it
      const r = await res.json();
      const lint = r.lint || [];  // names the Pi libraries do not have (app/pycheck.py)
      bot.checks[p.index] = { state: !r.ok ? 'bad' : lint.length ? 'warn' : 'ok', python: true, errors: r.errors || '', lint,
        blank_hint: r.blank_hint || '' };
      if (!r.ok || lint.length) bad = bad || bot.checks[p.index];
    } catch (e) {
      bot.checks[p.index] = { state: 'bad', python: true, errors: 'Could not run the Python check: ' + e.message };
    }
  }
  paint(bot);
  save();
  if (!bad) return null;
  return { kind: 'answer', report: (bad.state === 'bad'
    ? 'The Python grammar check found an error in your last program:\n\n```text\n' + bad.errors + '\n```\n\n' +
      (bad.blank_hint ? bad.blank_hint + '\n\n' : '')
    : 'The program\'s grammar is correct, but the automatic checker found names the libraries do not have:\n\n' +
      bad.lint.map((w) => '- ' + w).join('\n') + '\n\n') + FIX_WHOLE('the complete corrected program') };
}

async function checkCode(bot) {
  bot.checking = true;  // no picture worked out from the sketch while the checks (and their corrections) run
  try {
    await runChecks(bot);
  } finally {
    delete bot.checking;
    paint(bot);
  }
}

// One final answer (owner's choice A, 2026-10-16, design/previews/step40-one-final-answer.html): a correction is written
// where nobody sees it and takes the first answer's place, so the chat keeps one message per question. The AI writes its
// whole answer again and names the mistake on a first line of its own, which the app takes out and keeps for "What
// changed" (m.fixes, with the report and the version before, which practice learns from).
const FIX_WHOLE = (what) => 'Begin with one line "Fixed: <the mistake, in one short sentence a beginner understands>". ' +
  `Then write your whole answer again, corrected: the same explanation and steps, ${what}. Do not mention the mistake ` +
  'anywhere else. If you check carefully and the report is wrong, reply only "Fixed: nothing" and why, in one sentence.';
const FIX_PLAN = 'Begin with one line "Fixed: <the mistake, in one short sentence a beginner understands>", then send only ' +
  'the corrected ```circuit block, with the same parts and pins as the sketch. No other text. If you check carefully and ' +
  'the report is wrong, reply only "Fixed: nothing" and why, in one sentence.';
// A build answer without a circuit plan (Thiran Lite left it out in about 1 build answer of 4, 2026-10-05) gets the plan
// added, so the learner gets the picture and the Practice Lab (owner's choice, 2026-10-05). Not when the learner showed
// their own sketch: then the AI points to a line instead.
const PLAN_REQUEST = 'Your answer has no ```circuit block, so the app cannot draw the circuit or open the Practice Lab. ' +
  'Reply with only the ```circuit block for the sketch in your answer, with the same parts and pins. No other text.';
// A build request answered without any sketch (Thiran Lite did, 2026-10-06): the answer again, with the sketch. The
// request leaves room to say no, so a refusal stays a refusal.
const SKETCH_REQUEST = 'Your answer has no sketch. If you can help with this project, begin with one line "Fixed: added ' +
  'the sketch", then write your whole answer again with the complete sketch (with the blanks when learn-by-doing is on). ' +
  'If you cannot, reply only "Fixed: nothing" and why, in one sentence.';

// What the learner wrote themselves in a message: the main box and the reply boxes, never the quoted lines.
function ownWords(m) {
  return [m.text, ...quotesOf(m).map((q) => q.reply)].filter(Boolean).join(' ');
}

function wantsPlan(bot) {
  const i = state.messages.indexOf(bot);
  const asked = state.messages.slice(0, i).reverse().find((x) => x.role === 'user' && !x.kind);
  if (!asked || (/\bvoid\s+setup\s*\(/.test(ownWords(asked)) && /\bvoid\s+loop\s*\(/.test(ownWords(asked)))) return false;
  return !chainOf(bot).some((x) => Lab.findCircuitText(x.text || ''));
}

const BUILD_REQUEST = new RegExp(String.raw`^(?!\s*(what|why|when|which|where|who|should|how\s+(does|do|is|are)|is|are|can\s+the|does|explain|tell\s+me\s+about)\b)` +
  String.raw`[\s\S]*?\b(make|build|create|program|code|blink|drive|turn\s+on|measure|read|show|play|count|control|mix|log|send|` +
  String.raw`use|change|dim|fade|beep|move|spin|rotate|detect|sense|display|print|flash|light\s+up|follow|picks?|` +
  String.raw`want\s+(my|a|an|to)|help\s+me\s+(make|build))\b`, 'i');

function wantsSketch(bot) {
  const i = state.messages.indexOf(bot);
  const asked = state.messages.slice(0, i).reverse().find((x) => x.role === 'user' && !x.kind);
  const info = boardInfo(bot.board || state.settings.board);
  if (!asked || !info || info.compile === false) return false;
  if (/\bvoid\s+setup\s*\(/.test(ownWords(asked))) return false;  // the learner's own sketch: the AI points to a line
  if (/\b(cannot|can't|won't|will not|not able to|unable to)\b[^.]{0,60}\b(help|build|make|provide|create)/i.test(bot.text || '')) return false;
  return BUILD_REQUEST.test(ownWords(asked));
}

// Check, correct in place, check again: at most MAX_FIX_ROUNDS corrections.
async function runChecks(bot) {
  for (;;) {
    const need = await findProblem(bot);
    if (!need) { delete bot.unresolved; return; }
    if (bot.fixRound >= MAX_FIX_ROUNDS) { bot.unresolved = need.kind; return; }  // said under the answer, never hidden
    bot.fixRound++;
    if ((await correct(bot, need)) === 'stop') return;
  }
}

// The checks on one answer (they set its badges): what needs correcting, {kind, report}, or null.
async function findProblem(bot) {
  if (!bot.fixRound && !findSketches(bot.text || '').length && !/```\s*(python|py|micropython)\b/i.test(bot.text || '') &&
      wantsSketch(bot)) return { kind: 'sketch', report: SKETCH_REQUEST };
  const py = await checkPython(bot);
  if (py) return py;
  // Each sketch is compiled for its own board (an ESP32 sketch for the ESP32); code for a board the app cannot
  // compile for yet is marked "Not checked".
  const chosen = bot.board || state.settings.board;
  const found = findSketches(bot.text).slice(-3);
  for (const s of found) {
    s.board = compileBoardFor(s.code, chosen);
    if (!s.board) {
      const info = boardInfo(ESP32_CODE.test(s.code) ? 'esp32' : chosen);
      bot.checks[s.index] = { state: 'other', board: otherBoard(s.code) || (info ? info.name : 'this board') };
    }
  }
  const sketches = found.filter((s) => s.board);
  if (!sketches.length) { if (found.length) { paint(bot); save(); } return null; }
  for (const s of sketches) bot.checks[s.index] = { state: 'checking', slow: s.board === 'esp32' };
  paint(bot);

  let last = null;
  for (const s of sketches) {
    try {
      // The sketch as written (with its blanks): the server fills them, and repairs a missing ";" or ".h".
      const res = await api('/api/compile', { code: s.code, board: s.board, context: bot.text, repair: true });
      const r = await res.json();
      if (r.repaired && bot.text.includes(s.code)) {
        bot.text = bot.text.replace(s.code, () => r.repaired);  // the answer shows the repaired sketch
        s.code = r.repaired;
      }
      const state_ = !r.ok ? 'bad' : (r.lint && r.lint.length ? 'warn' : 'ok');
      bot.checks[s.index] = Object.assign({ state: state_ }, r);
    } catch (e) {
      bot.checks[s.index] = { state: 'bad', errors: 'Could not run the compiler: ' + e.message };
    }
    last = bot.checks[s.index];
    paint(bot);
  }
  save();

  // The newest sketch's errors or known beginner mistakes go back to the AI, so it corrects its own code.
  if (!last) return null;
  const keep = !bot.full && hasBlanks(sketches[sketches.length - 1].code) ? ' (keep the same [[blanks]])' : '';
  if (last.state === 'bad' && !last.missing_library) {
    return { kind: 'answer', report: `The compiler found errors in your last sketch (board: ${last.board || 'Arduino'}):\n\n` +
      '```text\n' + (last.errors || '').slice(0, 3000) + '\n```\n\n' +
      (last.api_hint ? 'From the installed library itself: ' + last.api_hint + ' Use only these.\n\n' : '') +
      (last.blank_hint ? last.blank_hint + '\n\n' : '') +
      FIX_WHOLE(`the complete corrected sketch${keep}, the wiring and the circuit plan`) };
  }
  if (last.state === 'warn') {
    return { kind: 'answer', report: 'The sketch compiles, but the automatic checker found problems that will make it misbehave:\n\n' +
      last.lint.map((w) => '- ' + w).join('\n') + '\n\n' + FIX_WHOLE(`the complete corrected sketch${keep}, the wiring and the circuit plan`) };
  }
  const circuitText = Lab.findCircuitText(bot.text);
  const labSketches = sketches.filter((s) => !notForLab(s.code));  // the Lab's Uno plan says nothing about ESP32 code
  if (circuitText && labSketches.length) {
    // An answer can hold several sketches (for example a sensor node and a gateway). The circuit plan
    // belongs to one of them, so compare it with the sketch it fits best.
    const problems = labSketches.map((s) => Lab.validate(circuitText, fillBlanks(s.code)))
      .reduce((best, p) => (p.length < best.length ? p : best));
    if (problems.length) {
      return { kind: 'circuit', report: 'The automatic checker found problems in the circuit plan (the ```circuit block for the Practice Lab):\n\n' +
        problems.map((p) => '- ' + p).join('\n') + '\n\n' + FIX_PLAN };
    }
  } else if (!circuitText && labSketches.length && wantsPlan(bot)) {
    return { kind: 'plan', report: PLAN_REQUEST };
  }
  return null;
}

// The correction itself: the report goes to Thiran with the chat; while it writes, the answer shows that it is being
// corrected; a usable correction takes its place. 'applied', 'retry' (it brought no code: the next round may ask
// again) or 'stop' (the learner stopped it, something failed, it said the report is wrong, or the learner asked on).
async function correct(front, need) {
  if (state.busy || state.messages[state.messages.length - 1] !== front) return 'stop';
  const draft = { role: 'assistant', text: '', thinking: '', streaming: true, board: front.board, area: front.area, planFirst: front.planFirst };
  front.fixing = need.kind;
  paint(front);
  await askThiran(draft, history().concat({ role: 'user', text: need.report, image: null }), false);
  delete front.fixing;
  const { reason, text } = splitFix(draft.text);
  const plan = need.kind === 'plan' || need.kind === 'circuit';
  const block = plan ? Lab.findCircuitText(text) : null;
  const refused = /^nothing\b/i.test(reason);
  const after = plan ? block && withCircuit(front.text, block) : text;  // a "correction" that changes nothing is none
  const usable = !draft.error && !draft.stopped && !refused && (plan ? !!block : hasCode(text)) && after !== front.text;
  const why = reason.replace(/^nothing[\s,.:;—-]*/i, '');  // "Fixed: nothing, the report is wrong because ..."
  front.fixes = (front.fixes || []).concat({ kind: need.kind,
    reason: refused ? (why ? why[0].toUpperCase() + why.slice(1) : 'Thiran found the report wrong.') : reason || reportReason(need.report),
    report: need.report, before: front.text, applied: usable });
  if (usable) {
    front.text = after;
    front.checks = [];
    if (draft.meta) front.meta = draft.meta;
    front.cutOff = !!draft.cutOff;
  }
  paint(front);
  save();
  if (usable) return 'applied';
  return draft.error || draft.stopped || refused ? 'stop' : 'retry';
}

const hasCode = (text) => findSketches(text).length > 0 || findPython(text).length > 0;

// A correction's first line, "Fixed: ...": the reason (shown under What changed) and the answer without it.
function splitFix(text) {
  const m = /^\s*(?:\*\*)?Fixed(?:\*\*)?\s*:?\s*(?:\*\*)?\s*(.*)(?:\n|$)/i.exec(text || '');
  if (!m) return { reason: '', text: (text || '').trim() };
  return { reason: m[1].replace(/\*+/g, '').trim(), text: text.slice(m[0].length).trim() };
}

// When the AI gave no reason: what the check found, in its own first words.
function reportReason(report) {
  if (report.startsWith('Your answer has no sketch')) return 'The answer had no sketch; Thiran added it.';
  if (report.startsWith('Your answer has no ```circuit')) return 'The answer had no circuit plan; Thiran added it.';
  const line = (/```text\n([^\n]+)/.exec(report) || /^- (.+)$/m.exec(report) || [, 'a mistake'])[1];
  return 'The check found: ' + line.replace(/^[^\s:]*:\d+:\d+:\s*/, '').slice(0, 200);
}

// The answer with its circuit plan put in: in place of the last ```circuit block, or at the end.
function withCircuit(text, block) {
  const all = [...text.matchAll(/```\s*circuit[^\n]*\n[\s\S]*?```/g)];
  const fenced = '```circuit\n' + block.replace(/\n?$/, '\n') + '```';
  if (!all.length) return `${text.trimEnd()}\n\n${fenced}`;
  const m = all[all.length - 1];
  return text.slice(0, m.index) + fenced + text.slice(m.index + m[0].length);
}

// While a correction is written: what the answer shows (owner's choice A, step40 preview).
const FIXING_WORDS = {
  answer: 'Thiran found a mistake in this code and is correcting it.',
  circuit: 'Thiran found a mistake in the circuit plan and is correcting it.',
  plan: 'Thiran is adding the circuit plan, for the picture and the Practice Lab.',
  sketch: 'Thiran is adding the sketch.',
};
function paintFixing(el, m) {
  const words = FIXING_WORDS[m.fixing];
  if (!words) return '';
  const codes = el.querySelectorAll('.body .code');
  const more = m.guided ? ' <small>You can keep reading; the blanks open when it is done.</small>' : ' <small>You can keep reading.</small>';
  if (m.fixing === 'answer' && codes.length) {
    const code = codes[codes.length - 1];
    code.classList.add('fixing');
    code.querySelector('.code-head').insertAdjacentHTML('afterend', `<div class="fixbar"><span class="spin"></span><span>${words}${more}</span></div>`);
    return '';
  }
  return `<div class="fixline"><span class="spin"></span><span>${words}</span></div>`;
}

// Under an answer Thiran corrected: one quiet line, and What changed. Add-ons that show the workings (the owner's)
// set body.show-workings: then it also holds what Thiran was told and the version before.
const fixOpen = new Set();
function fixLine(m) {
  const tried = m.fixes || [];
  const done = tried.filter((f) => f.applied);
  if (!tried.length || m.fixing || m.checking || m.streaming) return '';
  if (!done.length) {  // it kept its answer (it said the report is wrong, or brought no code): why, under What changed
    const open = fixOpen.has(m.id);
    return '<div class="checked"><span>Thiran looked into the check and kept its answer</span><span>·</span>' +
      `<button type="button" class="fix-toggle" aria-expanded="${open}">What changed</button></div>` +
      (open ? '<div class="changed"><p class="lbl">Why</p>' + tried.map((f) => `<p>${esc(f.reason)}</p>`).join('') + '</div>' : '');
  }
  const mistakes = done.filter((f) => f.kind === 'answer' || f.kind === 'circuit').length;
  const what = mistakes ? `Thiran corrected ${mistakes} mistake${mistakes > 1 ? 's' : ''} before showing you this`
    : done.some((f) => f.kind === 'sketch') ? 'Thiran added the sketch' : 'Thiran added the circuit plan';
  const still = !!m.unresolved || Object.values(m.checks || {}).some((c) => c && ['bad', 'warn'].includes(c.state));
  const open = fixOpen.has(m.id);
  const workings = document.body.classList.contains('show-workings');
  const more = !open ? '' : '<div class="changed"><p class="lbl">What changed</p>' + done.map((f) => `<p>${esc(f.reason)}</p>`).join('') +
    (workings ? done.map((f, i) => `<p class="lbl">What Thiran was told${done.length > 1 ? ` (correction ${i + 1})` : ''}</p>` +
      `<pre>${esc(f.report)}</pre><p class="lbl">The version before</p><pre>${esc(f.before)}</pre>`).join('') : '') + '</div>';
  return `<div class="checked">${still ? `<span>${what}; the check still found something${m.unresolved === 'circuit' ? ' in the circuit plan' : ''}</span>`
    : `<span class="ok">✓ Checked</span><span>· ${what}</span>`}<span>·</span>` +
    `<button type="button" class="fix-toggle" aria-expanded="${open}">What changed</button></div>${more}`;
}

// ---------------------------------------------------------------- learn-by-doing blanks
// In learn-by-doing mode the AI writes the full sketch but wraps a few key words like [[OUTPUT]].
// They are shown as boxes to fill in; the full sketch (blanks filled) is what gets compiled.

// Inner [..] groups are allowed so a bad blank like [[digits[n][i]]] is still recognised (and shown as code).
const BLANK_RE = /\[\[((?:[^[\]\n]|\[[^[\]\n]*\]){1,60}?)\]\]/g;
// The AI sometimes drops a bracket: "[[analogRead] (pin)". Repair it before anything else reads the code.
// Same repairs as fill_blanks in server.py, in the same order: "led.[[on]()]" first, then "[[analogRead] (pin)".
const repairBlanks = (code) => code.replace(/\[\[([A-Za-z_]\w*)\]\(([^()[\]\n]*)\)\](?!\])/g, '[[$1]]($2)')
  .replace(/\[\[([A-Za-z_]\w*)\](?!\])(?=\s*[(;)])/g, '[[$1]]')
  .replace(/\[\[([A-Za-z_]\w*)\(([^()[\]\n]*)\)\](?!\])/g, '[[$1]]($2)') // "[[analogRead(pin)]"
  .replace(/\.\(\s*\[\[([A-Za-z_]\w*)\]\]\s*\)/g, '.[[$1]]'); // "Pin.([[OUT]])" (the full Thiran, 2026-10-06)
const fillBlanks = (code) => repairBlanks(code).replace(BLANK_RE, '$1');
const hasBlanks = (code) => code.search(BLANK_RE) >= 0;
const sameAnswer = (a, b) => a.replace(/\s+/g, '').replace(/;$/, '') === b.replace(/\s+/g, '').replace(/;$/, '');

// The AI does not always follow the blank rules, so the app enforces them before showing the code
// (instantly, instead of asking the AI for another round):
// - at most a few blanks per level (extra ones are filled in), and no answers in the code comments;
// - numbers the learner may choose freely (delay times, Serial speed) are never blanks;
// - when the AI promised blanks but forgot the [[ ]] marks, the app picks good ones itself.
// More blanks at each level (owner's idea, 2026-10-11): the brains mostly ignore the number in the rules, so the app
// keeps it.
const MAX_BLANKS = { kid: 2, beginner: 4, maker: 6 };
// The fewest blanks an exercise has (tutor.py GUIDE_BLANKS: Kid 1 or 2, Beginner 3 or 4, Maker 5 or 6). Both brains
// often wrote only 1 (quality audit, 2026-10-05), so the app adds good ones up to this number.
const MIN_BLANKS = { kid: 1, beginner: 3, maker: 5 };
// Kid blanks stay obvious: only these words or a pin number, each with its choices in the hint ("HIGH or LOW?").
// Other blanks are filled in for a Kid.
const KID_CHOICES = [
  [/^(HIGH|LOW)$/, 'HIGH or LOW?'],
  [/^(OUTPUT|INPUT)$/, 'INPUT or OUTPUT?'],
  [/^INPUT_PULLUP$/, 'INPUT or INPUT_PULLUP?'],
  [/^digital(Read|Write)$/, 'digitalRead or digitalWrite?'],
  [/^analog(Read|Write)$/, 'analogRead or analogWrite?'],
  [/^(on|off)$/, 'on or off?'],
  [/^Pin\.(IN|OUT)$/, 'Pin.IN or Pin.OUT?'],
  [/^(LED|Button)$/, 'LED or Button?'],
  [/^\d+$/, 'which pin did you wire it to?'],
];
const kidChoice = (answer) => (KID_CHOICES.find(([re]) => re.test(answer)) || [])[1];
// A number has exactly one right answer only when it is a pin number (pinMode(9...), int ledPin = 9).
// Other numbers (delay times, map ranges, Serial speed) are the learner's free choice, so never blanks.
const PIN_CONTEXT = /(pinMode|digitalWrite|digitalRead|analogRead|analogWrite|attach|tone|noTone|\bLED|\bButton|\bPin|\bPWM|\bServo)\s*\(\s*$|\b\w*(pin|led|button|btn|relay|buzzer)\w*\s*=\s*$|#define\s+\w+\s+$/i;
const AUTO_BLANKS = [ // [pattern: (text before)(the word), hint], most useful first
  [/(\bpinMode\s*\([^,()]+,\s*)(OUTPUT|INPUT_PULLUP|INPUT)\b/, 'INPUT, OUTPUT or INPUT_PULLUP?'],
  [/()(\bdigitalRead)(?=\s*\()/, 'digitalRead or digitalWrite?'],
  [/(==\s*)(LOW|HIGH)\b/, 'HIGH or LOW?'],
  [/(\bdigitalWrite\s*\([^,()]+,\s*)(HIGH|LOW)\b/, 'HIGH or LOW?'],
  [/()(\banalogRead|\banalogWrite)(?=\s*\()/, 'analogRead or analogWrite?'],
];
const codeEnd = (line) => (line.indexOf('//') < 0 ? line.length : line.indexOf('//'));
// Learn-by-doing answer that promised blanks ("Fill in the blanks...") once it has finished arriving.
// Learn-by-doing answer with blanks, or one that promised them ("Fill in the blanks...") but forgot the [[ ]] marks,
// once it has finished arriving.
const wantsBlanks = (m) => !!(m.guided && !m.streaming && (/fill in the blank/i.test(m.text || '') || hasBlanks(m.text || '')));
// The learner asks for the full answer (the server's FULL_ASK, the same words): no boxes in that answer.
const FULL_ASK = new RegExp(String.raw`\b(just\s+(show|give|tell)\s+me|show\s+me\s+the\s+(answer|solution)s?|no\s+blanks|without\s+(the\s+|any\s+)?(blanks|gaps)` +
  String.raw`|(don'?t|do\s+not)\s+(want|need|give\s+me)\s+(the\s+|any\s+)?blanks|fill\s+(in\s+)?(the\s+blanks|them|it)\s+(in\s+)?for\s+me)\b` +
  String.raw`|\b(give|show|send|write|post|need|want|have|get|see|paste|share)\b[^.?!\n]{0,25}?\b(full|complete|whole|entire|finished|final)` +
  String.raw`\s+(code|sketch|program|answer|solution|version|output)\b`, 'i');

// "// Blank 2: what value (HIGH or LOW) lights the LED?" on a line without a box: the AI meant a blank there, but forgot
// the [[ ]] (Thiran Lite boxed only one of three, 2026-10-05), so the learner saw the question beside its answer. When a
// choice named in brackets stands in that line's code, that word becomes the box.
function boxLabelledBlanks(code) {
  return code.split('\n').map((line) => {
    const cut = codeEnd(line);
    const comment = line.slice(cut);
    if (cut === line.length || hasBlanks(line) || !/\bBlank\s*\d+\s*:/i.test(comment)) return line;
    const choices = [...comment.matchAll(/\(([^()]*\bor\b[^()]*)\)/gi)]
      .flatMap((m) => m[1].split(/\s*(?:,|\bor\b|\?)\s*/i)).filter((w) => /^[A-Za-z_][\w.]+$/.test(w));
    const head = line.slice(0, cut);
    for (const word of choices) {
      const re = new RegExp('(^|[^\\w.])(' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![\\w])');
      if (re.test(head)) return head.replace(re, '$1[[$2]]') + comment;
    }
    return line;
  }).join('\n');
}

function prepareCode(code, auto = false) {
  code = boxLabelledBlanks(repairBlanks(code));
  if (!hasBlanks(code) && !auto) return code;
  const max = MAX_BLANKS[state.settings.level] || 3;
  const kid = state.settings.level === 'kid';
  const cpp = /\bvoid\s+\w+\s*\(/.test(code); // Arduino code (// comments), otherwise Python (# comments)
  // A whole call as a blank ("analogRead(dialPin)") becomes just the command name.
  code = code.replace(/\[\[([A-Za-z_]\w*)\(([^[\]\n]*)\)\]\]/g, '[[$1]]($2)');
  const raw = code.split('\n');
  const found = [];
  raw.forEach((line, i) => {
    for (const m of line.matchAll(BLANK_RE)) {
      // A blank is one word (OUTPUT, digitalRead, Pin.OUT) or a pin number; anything else is shown as code.
      const word = /^[A-Za-z_][\w.]*$/.test(m[1]);
      const ok = word || (/^\d+$/.test(m[1]) && PIN_CONTEXT.test(line.slice(0, m.index)));
      found.push({ i, answer: m[1], ok: ok && (!kid || !!kidChoice(m[1])) });
    }
  });
  // Keep the allowed blanks, different words first (OUTPUT three times teaches little), up to the level's limit.
  const keep = new Set();
  const seen = new Set();
  for (const f of found) if (f.ok && keep.size < max && !seen.has(f.answer)) { keep.add(f); seen.add(f.answer); }
  for (const f of found) if (f.ok && keep.size < max) keep.add(f);
  const answers = new Set([...keep].map((f) => f.answer));
  let lines = raw.map((line, i) => {
    const mine = found.filter((f) => f.i === i);
    let k = -1;
    let filled = false;
    line = line.replace(BLANK_RE, (all, answer) => {
      k++;
      if (keep.has(mine[k])) return all;
      filled = true;
      return answer;
    });
    // A filled-in blank no longer needs its "// Blank 4: ..." hint.
    return filled && !hasBlanks(line) ? line.replace(/\s*\/\/\s*Blank\s*\d+\b.*$/i, '') : line;
  });
  const hints = new Map();
  // No blanks at all: the app picks up to the level's limit; too few: it adds some up to the level's minimum.
  const want = keep.size ? Math.min(max, MIN_BLANKS[state.settings.level] || 2) - keep.size : max;
  if (want > 0 && auto && /\bvoid\s+setup\s*\(/.test(code) && /\bvoid\s+loop\s*\(/.test(code)) addAutoBlanks(lines, want, answers, hints);
  lines = lines.map((line) => hideAnswers(line, answers, cpp));
  // Number the hints like the boxes (the AI sometimes writes "Blank 1" three times).
  let k = 0;
  return lines.map((line, i) => {
    if (hints.has(i)) {
      k++;
      return line + (line.includes('//') ? ` (Blank ${k}: ${hints.get(i)})` : ` // Blank ${k}: ${hints.get(i)}`);
    }
    const count = (line.match(BLANK_RE) || []).length;
    if (!count) return line.replace(/(\/\/\s*)Blank\s*\d+\s*:\s*/i, '$1'); // a hint label with no box: keep just the hint
    const first = k + 1;
    k += count;
    line = line.replace(/(\/\/.*?\bBlank\s*)\d+/i, `$1${first}`);
    return kid ? withKidChoice(line, cpp, first) : line;
  }).join('\n');
}

// A Kid's blank line ends with its choices ("HIGH or LOW?") when its hint does not offer them yet: the answer must
// stand next to an "or" ("HIGH or LOW?", "(OUTPUT) or ..."); "a standard input or one with a pull-up?" names no word
// a Kid can type, so it gets the choices.
function withKidChoice(line, cpp, n) {
  const answer = (line.match(BLANK_RE) || [''])[0].replace(/^\[\[|\]\]$/g, '');
  const choice = kidChoice(answer);
  if (!choice) return line;
  const at = cpp ? line.indexOf('//') : line.indexOf('#');
  if (at < 0) return line.replace(/\s*$/, '') + (cpp ? ' // ' : '  # ') + `Blank ${n}: ${choice}`;
  const word = answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const offered = /^\d+$/.test(answer) ? /\bwir(e|ed|ing)\b|\bwhich pin\b/i
    : new RegExp(`(^|[^\\w.])${word}\\)?\\s*(,|\\bor\\b)|(,|\\bor\\b)\\s*\\(?${word}(?![\\w])`, 'i');
  return offered.test(line.slice(at)) ? line : line.replace(/\s*$/, '') + ` (${choice})`;
}

// The AI sometimes shows the same program twice: complete, and with blanks. The complete copy would give the
// answers away, so it is folded away (still there when the learner wants it).
function solutionCopies(text) {
  const blocks = [];
  const re = /^[ \t]*```\s*([\w+#-]*)[^\n]*\n([\s\S]*?)^[ \t]*```/gm;
  let m;
  let index = 0;
  while ((m = re.exec(text))) blocks.push({ index: index++, lang: m[1].toLowerCase(), code: m[2] });
  const norm = (c) => fillBlanks(c).split('\n').map((l) => l.replace(/(\/\/|#(?!include|define)).*$/, '').replace(/\s+/g, ''))
    .filter(Boolean).join('\n');
  const blanked = blocks.filter((b) => b.lang !== 'circuit' && hasBlanks(b.code)).map((b) => norm(b.code));
  return new Set(blocks.filter((b) => b.lang !== 'circuit' && !hasBlanks(b.code) && blanked.includes(norm(b.code)))
    .map((b) => b.index));
}

// Code boxes to fold away in a learn-by-doing answer, with the label shown on the fold.
function foldedBlocks(m) {
  const folded = new Map();
  for (const i of solutionCopies(m.text)) folded.set(i, 'Complete version (open it after you have tried the blanks)');
  // When the learner showed their own code, a full corrected sketch would do the fixing for them,
  // unless they asked for the answer.
  const i = state.messages.indexOf(m);
  const asked = state.messages.slice(0, i).reverse().find((x) => x.role === 'user' && !x.kind);
  const theirCode = asked && /\bvoid\s+setup\s*\(/.test(ownWords(asked)) && /\bvoid\s+loop\s*\(/.test(ownWords(asked));
  const wantsAnswer = asked && /just show|full (answer|code)|correct(ed)? (code|sketch)|fix it for me|give me the code/i.test(ownWords(asked));
  if (theirCode && !wantsAnswer) {
    for (const s of findSketches(m.text)) {
      if (!hasBlanks(s.code) && !folded.has(s.index)) folded.set(s.index, 'Corrected version (open it only if you are stuck)');
    }
  }
  return folded;
}

function addAutoBlanks(lines, max, answers, hints) {
  // First pass: only words that are not a blank yet (a second OUTPUT box teaches little); second pass: any.
  for (let pass = 0; pass < 2 && hints.size < max; pass++) {
    for (const [re, hint] of AUTO_BLANKS) {
      if (hints.size >= max) break;
      const i = lines.findIndex((line, j) => {
        if (hints.has(j) || hasBlanks(line) || /^\s*(#|\/\/)/.test(line)) return false;
        const m = line.slice(0, codeEnd(line)).match(re);
        return !!m && (pass > 0 || !answers.has(m[2]));
      });
      if (i < 0) continue;
      const cut = codeEnd(lines[i]);
      lines[i] = lines[i].slice(0, cut).replace(re, (all, before, word) => {
        answers.add(word);
        return before + '[[' + word + ']]';
      }) + lines[i].slice(cut);
      hints.set(i, hint);
    }
  }
}

// The answers of the blanks never stand in a hint comment: // in Arduino code, # in Python (a Python hint gave "on"
// away in "led.[[on]]()  # switch it on", 2026-10-11).
function hideAnswers(line, answers, cpp = true) {
  const at = cpp ? line.indexOf('//') : line.indexOf('#');
  if (at < 0) return line;
  let comment = line.slice(at);
  for (const answer of answers) {
    const word = new RegExp('(^|[^\\w])(' + answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![\\w])', 'g');
    comment = comment.replace(word, (all, before, found, offset) => {
      // Keep the choices themselves ("(INPUT or OUTPUT?)", "INPUT, OUTPUT or INPUT_PULLUP?"): the word right beside an
      // "or" or a comma. The same word elsewhere in the hint ("HIGH turns it on (HIGH or LOW?)") is hidden.
      const after = comment.slice(offset + all.length);
      const ahead = comment.slice(0, offset + before.length);
      return /^\)?\s*(,|\bor\b)/i.test(after) || /(,|\bor)\s*\(?$/i.test(ahead) ? all : before + '____';
    });
  }
  return line.slice(0, at) + comment;
}

const blankCount = (code, auto) => (prepareCode(code, auto).match(BLANK_RE) || []).length;

function codeHtml(code, block, auto, lang = '') {
  const src = prepareCode(code, auto);
  const colour = CODE_LANGS.test(lang);
  let n = 0;
  let last = 0;
  let out = '';
  // The blanks become input boxes; only the code between them gets colours.
  for (const m of src.matchAll(BLANK_RE)) {
    out += colour ? highlight(src.slice(last, m.index)) : esc(src.slice(last, m.index));
    n++;
    const answer = esc(m[1]);
    out += `<input class="blank" data-key="${block}.${n}" data-answer="${answer}" placeholder="${n}" ` +
      `size="${Math.max(5, answer.length + 2)}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Blank ${n}">`;
    last = m.index + m[0].length;
  }
  return out + (colour ? highlight(src.slice(last)) : esc(src.slice(last)));
}

// Code colours, "Leonardo's inks" (design/maker-ai/DESIGN.md): language words verdigris, commands ochre, ready-made
// values lapis, numbers lilac, text in quotes sage, notes for people grey italics. A word inside a comment or a string
// keeps that comment's or string's colour. Only for program code, not for text or data blocks.
const CODE_LANGS = /^(|c|cpp|c\+\+|arduino|ino|python|py|python3|micropython)$/i;
const CODE_WORDS = new Set(('void int long short float double bool boolean char byte word unsigned signed const static ' +
  'struct enum class if else for while do return switch case default break continue def import from as elif try except ' +
  'finally with pass lambda and or not in is global yield').split(' '));
const CODE_CONSTS = new Set('HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN true false None True False'.split(' '));
const CODE_DIRECTIVE = /^(#\s*(?:include|define|undef|ifdef|ifndef|if|elif|else|endif|pragma)\b)(.*)$/;
const CODE_TOKEN = new RegExp([
  /(\/\/.*|\/\*[\s\S]*?\*\/|#.*)/.source,                       // 1: comment, or a C line starting with # (sorted below)
  /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/.source,         // 2: text in quotes
  /\b(0x[0-9A-Fa-f]+|\d+(?:\.\d+)?)\b/.source,                 // 3: number
  /\b([A-Za-z_]\w*)(?=\s*\()/.source,                          // 4: a name followed by "(": a command
  /\b([A-Za-z_]\w*)\b/.source,                                 // 5: any other word
].join('|'), 'g');

const span = (cls, text) => `<span class="${cls}">${esc(text)}</span>`;

function highlight(text) {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(CODE_TOKEN)) {
    const [all, note, quoted, num, fn, word] = m;
    out += esc(text.slice(last, m.index));
    if (note) {
      const dir = CODE_DIRECTIVE.exec(note);  // #define LED_PIN 13: the directive, then the rest coloured normally
      out += dir ? span('code-pre', dir[1]) + highlight(dir[2]) : span('code-com', note);
    } else if (quoted) out += span('code-str', quoted);
    else if (num) out += span('code-num', num);
    else if (fn) out += span(CODE_WORDS.has(fn) ? 'code-word' : 'code-fn', fn);
    else if (CODE_WORDS.has(word)) out += span('code-word', word);
    else if (CODE_CONSTS.has(word)) out += span('code-const', word);
    else out += esc(all);
    last = m.index + all.length;
  }
  return out + esc(text.slice(last));
}

function blankBar(m, block, code) {
  const auto = wantsBlanks(m);
  const count = blankCount(code, auto);
  if (!count) return '';
  const states = [];
  for (let n = 1; n <= count; n++) states.push(((m.blanks || {})[block + '.' + n] || {}).s || '');
  const right = states.filter((s) => s === 'ok').length;
  const shown = states.filter((s) => s === 'shown').length;
  let text;
  let done = false;
  if (right + shown === count) {
    done = true;
    text = shown ? 'Here is the answer. Read each filled line and its comment, then copy the code into your simulator.'
      : `✓ All ${count} right! Copy the code into your simulator and try it.`;
  } else if (states.includes('case')) {
    // Right word, wrong capitals: teach the rule for that kind of word, without showing the answer.
    const answers = [...prepareCode(code, auto).matchAll(BLANK_RE)].map((x) => x[1]);
    const nums = states.map((s, i) => (s === 'case' ? i + 1 : 0)).filter(Boolean);
    const first = answers[nums[0] - 1] || '';
    const rule = /^[A-Z0-9_]+$/.test(first)
      ? "Arduino's ready-made words, like OUTPUT, HIGH and LOW, are always written in CAPITALS."
      : /[a-z][A-Z]/.test(first)
        ? 'Command names start with a small letter and have a capital at each new word, like pinMode.'
        : 'Check every capital letter.';
    const which = nums.length === 1 ? `blank ${nums[0]} is the right word` : `blanks ${nums.join(' and ')} are the right words`;
    text = `${right} of ${count} right. Almost: ${which}, but code is case-sensitive. ${rule}`;
  } else if (states.includes('bad')) {
    text = `${right} of ${count} right. Read the hint in the comment on each red line and try again.`;
  } else {
    text = count === 1 ? 'Fill in the blank, then press Check.' : `Fill in the ${count} blanks, then press Check.`;
  }
  return `<div class="blank-bar${done ? ' done' : ''}"><span>${esc(text)}</span>` +
    (done ? '' : '<button type="button" class="blank-check">Check</button><button type="button" class="blank-show">Show the answer</button>') +
    '</div>';
}

function blanksSolved(m, block, code) {
  const count = blankCount(code, wantsBlanks(m));
  for (let n = 1; n <= count; n++) {
    const s = ((m.blanks || {})[block + '.' + n] || {}).s;
    if (s !== 'ok' && s !== 'shown') return false;
  }
  return true;
}

// Check or reveal every blank in one code box.
function markBlanks(m, codeEl, reveal) {
  m.blanks = m.blanks || {};
  for (const input of codeEl.querySelectorAll('input.blank')) {
    const answer = input.dataset.answer;
    const v = input.value.trim();
    const old = m.blanks[input.dataset.key] || {};
    let s;
    if (sameAnswer(v, answer)) s = old.s === 'shown' ? 'shown' : 'ok';
    else if (reveal) s = 'shown';
    else if (!v) s = 'bad';
    else s = sameAnswer(v.toLowerCase(), answer.toLowerCase()) ? 'case' : 'bad';
    // Each Check of a blank not solved yet counts a try, for "right the first time" on Your log (2026-10-12).
    const t = !reveal && v && old.s !== 'ok' && old.s !== 'shown' ? (old.t || 0) + 1 : old.t || 0;
    // A right answer is stored exactly as written in the sketch (so "LOW;" does not end up as LOW;); in copied code).
    m.blanks[input.dataset.key] = { v: s === 'ok' || s === 'shown' ? answer : v, s, ...(t ? { t } : {}) };
  }
  save();
  paint(m);
}

// Copy what the learner sees: their own answers, or ____ where a blank is still empty.
function codeTextOf(codeEl) {
  return [...codeEl.childNodes].map((n) =>
    (n.nodeType === 1 && n.matches('input.blank') ? (n.value.trim() || '____') : n.textContent)).join('');
}

// Answers whose code is all for another board (an ESP32...): the picture and Lab show an Uno, so leave them out.
function forOtherBoard(m) {
  const chosen = m.board && boardInfo(m.board);
  if (chosen && (chosen.lab === false || chosen.compile === false)) return true;  // "lab": servers since the ESP32 check
  const sketches = findSketches(m.text || '');
  return sketches.length > 0 && sketches.every((s) => notForLab(s.code));
}

// The circuit to practise for an answer: the AI's plan, or one worked out from its sketch.
// When no answer to a question brought a circuit plan, even after the app asked for one, the picture and the Practice
// Lab show the circuit worked out from the sketch (owner's choice, 2026-10-05): once per question, on its last sketch,
// and only after the checks and their rounds are over (so it never sits beside the AI's own plan).
function derivedPlan(m) {
  if (m.streaming || m.error || m.checking || forOtherBoard(m)) return null;
  const chain = chainOf(m);
  if (chain.some((x) => x.streaming || x.checking || Lab.findCircuitText(x.text || ''))) return null;
  const withSketch = chain.filter((x) => findSketches(x.text || '').length);
  if (withSketch[withSketch.length - 1] !== m) return null;
  const sketches = findSketches(m.text);
  if (notForLab(sketches[sketches.length - 1].code)) return null;
  const derived = Lab.deriveCircuit(fillBlanks(sketches[sketches.length - 1].code));
  return derived ? JSON.stringify(derived) : null;
}

function labCircuitFor(m) {
  if (forOtherBoard(m)) return null;
  const plan = Lab.findCircuitText(m.text);
  if (plan && !Lab.parseCircuit(plan).problems.length) return plan;
  if (!plan) return derivedPlan(m);
  const sketches = findSketches(m.text);  // a plan the Lab cannot use: the circuit worked out from this answer's sketch
  if (!sketches.length || notForLab(sketches[sketches.length - 1].code)) return null;
  const derived = Lab.deriveCircuit(fillBlanks(sketches[sketches.length - 1].code));
  return derived ? JSON.stringify(derived) : null;
}

// The Practice Lab needs a mouse and a big screen, so it is only offered on computers.
const isComputer = () => matchMedia('(pointer: fine)').matches && window.innerWidth >= 900;

function labInvite(m) {
  if (m.streaming || m.error || m.declined || !labCircuitFor(m)) return '';
  if (!isComputer()) {
    return '<div class="lab-invite"><span><svg class="i-line" aria-hidden="true"><use href="#i-computer"/></svg>Open Thiran AI on your computer to build this circuit in the Practice Lab.</span></div>';
  }
  const done = m.labDone;
  return `<div class="lab-invite"><span>${done ? '✓ You built this circuit in the Lab.' : '<svg class="i-line" aria-hidden="true"><use href="#i-breadboard"/></svg>Build this circuit yourself on a virtual breadboard.'}</span>` +
    `<button type="button" class="lab-go">${done ? 'Practise again' : 'Practise in Lab'}</button></div>`;
}

function openLab(m) {
  const circuit = labCircuitFor(m);
  if (!circuit) return;
  // Title: the learner's own question that led to this answer.
  const i = state.messages.indexOf(m);
  const asked = state.messages.slice(0, i).reverse().find((x) => x.role === 'user' && !x.kind);
  const title = asked && asked.text ? asked.text : 'Build the circuit';
  Lab.open({
    circuit,
    title: title.replace(/\s+/g, ' ').slice(0, 70),
    state: m.lab && m.lab.circuit === circuit ? m.lab.state : null,
    onChange: (labState) => {
      m.lab = { circuit, state: labState };
      save();
    },
    onDone: () => { m.labDone = true; save(); paint(m); },
    onToast: toast,
  });
}

function checkBadge(check) {
  if (!check) return '';
  if (check.python) {
    if (check.state === 'warn') {
      const n = check.lint.length;
      return `<details class="check warn"><summary>⚠ Grammar is correct, but ${n} likely mistake${n > 1 ? 's' : ''} found</summary>` +
        `<pre>${esc(check.lint.join('\n\n'))}</pre></details>`;
    }
    return check.state === 'ok'
      ? '<div class="check ok">✓ Python grammar is correct (the app checks it, but cannot run it)</div>'
      : `<details class="check bad"><summary>✗ Python grammar error</summary><pre>${esc(check.errors || '')}</pre></details>`;
  }
  if (check.state === 'other') {
    // The boards this computer really checks (a board kit that is not installed is not one of them)
    const checked = ((state.status && state.status.boards) || []).filter((b) => b.compile).map((b) => b.name).join(', ');
    return `<div class="check other">Not checked: this code is for ${esc(check.board)}. ` +
      `Thiran AI can compile-check code for ${esc(checked || 'Arduino boards')} on this computer.</div>`;
  }
  if (check.state === 'checking') {
    return '<div class="check checking"><span class="spin"></span>Checking with the Arduino compiler…' +
      (check.slow ? ' (ESP32 takes about a minute)' : '') + '</div>';
  }
  if (check.state === 'ok') {
    const pct = check.flash ? Math.max(1, Math.round((100 * check.flash.used) / check.flash.max)) : null;
    return `<div class="check ok">✓ Compiles for ${esc(check.board || 'Arduino')}` +
      (pct !== null ? ` · uses ${pct}% of program memory` : '') + '</div>';
  }
  if (check.state === 'warn') {
    const n = check.lint.length;
    return `<details class="check warn"><summary>⚠ Compiles, but ${n} likely mistake${n > 1 ? 's' : ''} found</summary>` +
      `<pre>${esc(check.lint.join('\n\n'))}</pre></details>`;
  }
  if (check.missing_library) {
    return `<div class="check warn">Needs the <code>${esc(check.missing_library)}</code> library, which is not installed yet.</div>`;
  }
  const count = ((check.errors || '').match(/error:/g) || []).length || 1;
  return `<details class="check bad"><summary>✗ ${count} compiler error${count > 1 ? 's' : ''}</summary>` +
    `<pre>${esc(check.errors || '')}</pre></details>`;
}

// ---------------------------------------------------------------- rendering

function renderAll() {
  const chat = $('#chat');
  chat.innerHTML = '';
  for (const m of state.messages) appendMessage(m);
  $('#welcome').hidden = state.messages.length > 0;
  renderAreaSwitch();
  scrollToBottom(true);
  scheduleWork();
}

function appendMessage(m) {
  $('#welcome').hidden = true;
  const el = document.createElement('div');
  el.className = 'msg ' + m.role + (m.kind ? ' ' + m.kind : '');
  el.dataset.id = m.id;
  if (m.role === 'assistant') {
    el.innerHTML = '<div class="think-side" hidden><span class="think-anim"></span><details class="thinking empty"><summary>' +
      '<span class="think-words">Thiran is thinking…</span><svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>' +
      '</summary><div class="thinking-text"></div></details></div>' +
      '<div class="body"></div><div class="plan-slot"></div><div class="fix-slot"></div><div class="pic-slot"></div><div class="invite-slot"></div>' +
      '<div class="macts" role="group" aria-label="This answer" hidden>' + actButton('copy', 'i-copy', 'Copy') +
      actButton('rethink', 'i-redo', 'Rethink') + '<div class="meta" hidden></div></div><div class="error" hidden></div>';
  }
  $('#chat').append(el);
  const details = el.querySelector('.thinking');
  if (details) {
    details.querySelector('summary').addEventListener('click', (e) => { if (details.classList.contains('empty')) e.preventDefault(); });
    details.addEventListener('toggle', () => { if (details.dataset.want !== String(details.open)) details.dataset.touched = '1'; });
  }
  paint(m);
}

// Opens or folds the thinking by itself (while it thinks / once the answer starts), unless the learner chose.
function autoFold(details, open) {
  if (details.dataset.touched || details.open === open) return;
  details.dataset.want = String(open);  // the toggle that follows is Thiran's, not the learner's
  details.open = open;
}

// The same circuit as the last one in the chat is not drawn again (owner's test, 2026-10-09: the calculator's circuit
// came back in nearly every answer). A changed part, value or wire shows the new picture.
function circuitKey(plan) {
  const c = Lab.parseCircuit(plan);
  if (!c.parts) return plan;
  const parts = c.parts.map((p) => [p.id, p.type, p.value || '', p.color || ''].join('|')).sort();
  const pairs = (c.pairs || []).map((p) => [...p].sort().join('~')).sort();
  return JSON.stringify([parts, pairs]);
}

function sameCircuitAsBefore(m, plan) {
  for (let j = state.messages.indexOf(m) - 1; j >= 0; j--) {
    const x = state.messages[j];
    if (x.role !== 'assistant' || x.error || forOtherBoard(x)) continue;
    const before = Lab.findCircuitText(x.text || '') || derivedPlan(x);
    if (before) return circuitKey(before) === circuitKey(plan);
  }
  return false;
}

// When an answer contains a circuit plan, show a picture of the finished circuit (phones too).
// It is drawn once per plan, not on every repaint.
// In learn-by-doing mode the finished circuit stays hidden until the learner asks to see it.
function pictureHidden(m) {  // also the side panel's rule (current board)
  const i = state.messages.indexOf(m);
  const asked = state.messages.slice(0, i).reverse().find((x) => x.role === 'user' && !x.kind);
  const wantsPicture = asked && /\b(pic(ture)?s?|diagram|draw(ing)?|image|schematic)\b/i.test(asked.text);
  return !!(m.guided && !m.picOpen && !wantsPicture);
}

function paintPicture(el, m) {
  const slot = el.querySelector('.pic-slot');
  let plan = !m.streaming && !m.error && !m.declined && !forOtherBoard(m) ? Lab.findCircuitText(m.text) || derivedPlan(m) : null;
  if (plan && sameCircuitAsBefore(m, plan)) plan = null;
  if (!plan) { if (slot.dataset.plan) { slot.innerHTML = ''; delete slot.dataset.plan; } return; }
  const i = state.messages.indexOf(m);
  const asked = state.messages.slice(0, i).reverse().find((x) => x.role === 'user' && !x.kind);
  const hide = pictureHidden(m);
  const key = (hide ? 'hidden:' : '') + plan;
  if (slot.dataset.plan === key) return;
  slot.dataset.plan = key;
  if (hide) {
    slot.onclick = null;
    slot.innerHTML = '<div class="pic-reveal"><span><svg class="i-line" aria-hidden="true"><use href="#i-image"/></svg>Try building it from the steps first.</span>' +
      '<button type="button" class="pic-open">Show the finished circuit</button></div>';
    return;
  }
  if (!Lab.picture(slot, plan, asked ? asked.text.slice(0, 70) : '')) delete slot.dataset.plan;
}

const pending = new Set();
function schedulePaint(m) {
  if (pending.has(m)) return;
  pending.add(m);
  requestAnimationFrame(() => { pending.delete(m); paint(m); });
}

function paint(m) {
  const el = document.querySelector(`.msg[data-id="${m.id}"]`);
  if (!el) return;
  const stick = follow;

  if (m.role === 'user' && m.kind === 'compiler') {
    el.innerHTML = '<details><summary>Check report sent to the AI to fix</summary>' +
      `<pre>${esc(m.text)}</pre></details>`;
  } else if (m.role === 'user') {
    let html = '';
    if (m.image) html += `<img src="${m.image}" alt="Your photo">`;
    else if (m.hadImage) html += '<div class="photo-gone">(photo not kept after reload)</div>';
    html += quotesAbove(m);
    if (m.text) html += `<div class="bubble">${esc(m.text)}</div>`;
    if (m.text || quotesOf(m).length) html += MESSAGE_ACTS;
    el.innerHTML = html;
  } else {
    // No card while Thiran thinks (owner's choice B): the turning circle at the side, and "Thiran is thinking… ⌄",
    // which shows the AI's thinking live; once the answer starts it folds to "What Thiran thought ⌄".
    const waiting = !m.text && !m.error && !m.stopped;
    el.classList.toggle('waiting', waiting);
    el.querySelector('.think-side').hidden = !waiting && !m.thinking;
    const anim = el.querySelector('.think-anim');
    if (waiting && !anim.querySelector('.thinker')) {  // created once per answer, so the animation never restarts
      anim.innerHTML = thinkerSvg();
      startThinking();
    } else if (!waiting) anim.innerHTML = '';
    const thinking = el.querySelector('.thinking');
    thinking.classList.toggle('empty', !m.thinking);
    el.querySelector('.think-words').textContent = waiting ? 'Thiran is thinking…' : 'What Thiran thought';
    const box = el.querySelector('.thinking-text');
    if (box.textContent !== (m.thinking || '')) {
      const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 24;  // follow the newest words, unless scrolled up
      box.textContent = m.thinking || '';
      if (atEnd) box.scrollTop = box.scrollHeight;
    }
    if (m.streaming) autoFold(thinking, waiting && !!m.thinking);

    const body = el.querySelector('.body');
    body.classList.remove('plan-card');
    const focused = body.contains(document.activeElement) && document.activeElement.dataset.key;
    const planning = !!m.planFirst && !m.streaming;
    if (m.text) {
      // While blanks are still open, the compile badge would only distract (it is about the finished code).
      const auto = wantsBlanks(m);
      const folded = m.guided && !m.streaming ? foldedBlocks(m) : null;
      body.innerHTML = markdown(m.full ? fillBlanks(m.text).replace(/^.*Fill in the blanks and press Check.*$/gim, '') : m.text, (lang, code, i) => blankBar(m, i, code) +
        (m.fixing || (blankCount(code, auto) && !blanksSolved(m, i, code)) ? '' : checkBadge(m.checks && m.checks[i])), auto, folded);
      for (const input of body.querySelectorAll('input.blank')) {
        const b = (m.blanks || {})[input.dataset.key];
        if (!b) continue;
        input.value = b.v;
        if (b.s) input.classList.add(b.s === 'case' ? 'bad' : b.s);
      }
      if (m.fixing) body.querySelectorAll('input.blank').forEach((input) => { input.disabled = true; });  // they wait for the correction
      if (planning) paintPlanning(body, m);
      if (focused) {
        const input = body.querySelector(`input.blank[data-key="${focused}"]`);
        if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
      }
    } else body.innerHTML = '';
    el.querySelector('.plan-slot').innerHTML = planChips(m);
    el.querySelector('.fix-slot').innerHTML = paintFixing(el, m) + fixLine(m);
    paintPicture(el, m);
    el.querySelector('.invite-slot').innerHTML = labInvite(m);

    const meta = el.querySelector('.meta');
    const parts = [];
    if (m.meta) parts.push(m.meta.model, m.meta.speed + ' tokens/s');
    if (m.stopped) parts.push('stopped');
    if (m.cutOff) parts.push('answer hit the length limit');
    meta.textContent = parts.join(' · ');
    const reportable = !m.streaming && !!m.text && !m.error;  // "Something wrong?" (shown only with a report address)
    if (reportable) {
      const flag = document.createElement('button');
      flag.type = 'button';
      flag.className = 'flag';
      flag.dataset.report = m.id;
      flag.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-flag"/></svg>Something wrong?';
      meta.append(parts.length ? ' · ' : '', flag);
    }
    meta.hidden = !parts.length && !reportable;
    const done = !m.streaming && !!m.text;
    el.querySelectorAll('.mact').forEach((b) => { b.hidden = !done; });
    el.querySelector('.macts').hidden = !done && meta.hidden;

    const error = el.querySelector('.error');
    error.hidden = !m.error;
    error.textContent = m.error || '';
  }
  scheduleWork();  // the current code and board (side panel)
  if (stick) scrollToBottom();
}


// ---------------------------------------------------------------- Reply to a line (owner's choice, 16 Dec 2026)
// Select anything in a message (even one letter): a small bar offers Reply (the words wait above the message box as a
// quote, up to 5) and Copy. A sent message keeps its quotes; a click on one jumps to the line's message.
const MAX_QUOTES = 5;
const MAX_QUOTE_CHARS = 600;
let selNow = null;  // { text, from } of the selection the bar is showing

// A user message's quotes, each with the learner's own reply under it (older ones may have none).
const quotesOf = (m) => (m.quotes || []).filter((q) => q && q.text);

// What the AI reads for a message with quotes (spec 16 Dec 2026): each line, with the learner's reply to it.
function quotedText(m) {
  const list = quotesOf(m);
  if (!list.length) return m.text;
  const mine = (q) => (q.reply ? `\nMy reply: ${q.reply}` : '');
  const head = list.length === 1
    ? `About this line from the chat: “${list[0].text}”${mine(list[0])}`
    : 'Reply to each of these lines from the chat separately.\n' + list.map((q, i) => `${i + 1}. “${q.text}”${mine(q)}`).join('\n');
  return head + (m.text ? '\n\n' + m.text : '');
}

// The quotes and replies as plain lines (Copy on a message): “line”, then the reply under it.
function copyTextOf(m) {
  const list = quotesOf(m);
  if (!list.length) return m.text;
  return list.map((q) => `“${q.text}”` + (q.reply ? `\n${q.reply}` : '')).join('\n') + (m.text ? '\n\n' + m.text : '');
}

// The sent message: each quote with its reply under it, then the main words (if any) as a normal bubble.
function quotesAbove(m) {
  return quotesOf(m).map((q) => '<div class="pair">' +
    `<button type="button" class="q-in" data-from="${esc(q.from || '')}" title="Show this line in the chat">“${esc(q.text)}”</button>` +
    (q.reply ? `<div class="bubble">${esc(q.reply)}</div>` : '') + '</div>').join('');
}

// The placeholder of the main box: "What should change?" after Change something, "Anything else? (optional)" while
// lines wait for their replies, else the usual words.
function restPlaceholder() {
  return state.askNote || (state.quotes.length ? 'Anything else? (optional)' : $('#input').dataset.ph || '');
}

function paintPlaceholder() {
  $('#input').setAttribute('placeholder', predict.text ? `${predict.text}   ·  Tab` : restPlaceholder());
}

// Above the message box: one block per quote, each with its own small reply box (preview, 16 Dec 2026).
function renderQuotes(focus) {
  const host = $('#quoteStrips');
  host.innerHTML = state.quotes.map((q, i) => '<div class="lr"><div class="lq"><svg class="i" aria-hidden="true"><use href="#i-reply"/></svg>' +
    `<i>“${esc(q.text)}”</i><button type="button" data-q="${i}" aria-label="Remove this line">×</button></div>` +
    `<textarea class="lin" rows="1" data-r="${i}" placeholder="Your reply to this line…" aria-label="Your reply to this line"></textarea></div>`).join('');
  host.querySelectorAll('textarea').forEach((t, i) => { t.value = state.quotes[i].reply || ''; growBox(t); });
  if (state.quotes.length) clearPrediction();
  paintPlaceholder();
  if (focus !== undefined) { const t = host.querySelectorAll('textarea')[focus]; if (t) t.focus(); else $('#input').focus(); }
}

function growBox(t) {
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight + 2, 120) + 'px';
}

// Everything meant for the next message only: quotes, "What should change?" and its planning flag.
function clearNext() {
  state.planOnce = false;
  state.askNote = '';
  clearQuotes();
  paintPlaceholder();
}

function clearQuotes() {
  if (!state.quotes.length) return;
  state.quotes = [];
  renderQuotes();
}

function addQuote(raw, from) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUOTE_CHARS).trim();
  if (!text) return;
  const same = state.quotes.findIndex((q) => q.text === text);
  if (same >= 0) { renderQuotes(same); return; }
  if (state.quotes.length >= MAX_QUOTES) { toast('Up to 5 lines at a time'); return; }
  state.quotes.push({ text, from, reply: '' });
  renderQuotes(state.quotes.length - 1);
}

// The learner's selection inside one message (a bubble or an answer's words), else null. Not in inputs or the composer.
function messageSelection() {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  let node = range.commonAncestorContainer;
  if (node.nodeType !== 1) node = node.parentElement;
  if (!node || node.closest('input, textarea, .edit-box, .macts, .q-in, .plan-slot, .sel-bar')) return null;
  const box = node.closest('.msg .bubble, .msg.assistant .body');
  if (!box) return null;
  const raw = sel.toString();
  if (!raw.trim()) return null;
  return { raw, from: box.closest('.msg').dataset.id, range };
}

function hideSelBar() { $('#selBar').hidden = true; selNow = null; }

function showSelBar() {
  const s = messageSelection();
  if (!s) { hideSelBar(); return; }
  selNow = { text: s.raw, from: s.from };
  const bar = $('#selBar');
  bar.hidden = false;
  const rects = s.range.getClientRects();
  const first = rects.length ? rects[0] : s.range.getBoundingClientRect();
  const w = bar.offsetWidth, h = bar.offsetHeight;
  let top = first.top - h - 6;
  if (top < 8) top = (rects.length ? rects[rects.length - 1] : first).bottom + 6;
  bar.style.top = Math.round(top) + 'px';
  bar.style.left = Math.round(Math.max(8, Math.min(first.left, innerWidth - w - 8))) + 'px';
}

function wireSelection() {
  let down = false;
  document.addEventListener('mousedown', (e) => { down = true; if (!e.target.closest('#selBar')) hideSelBar(); });
  document.addEventListener('mouseup', () => { down = false; setTimeout(showSelBar, 0); });
  document.addEventListener('selectionchange', () => { if (!down) setTimeout(showSelBar, 0); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideSelBar(); });
  $('#scroll').addEventListener('scroll', hideSelBar, { passive: true });
  $('#selBar').addEventListener('mousedown', (e) => e.preventDefault());  // keep the selection while the button is pressed
  $('#selBar').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !selNow) return;
    const now = selNow;
    hideSelBar();
    if (b.dataset.sel === 'reply') {
      getSelection().removeAllRanges();  // before the focus moves to the reply box
      addQuote(now.text, now.from);
    } else {
      copyText(now.text).then(() => toast('Copied'), () => toast('Could not copy. Press Ctrl+C instead.'));
      getSelection().removeAllRanges();  // the bar must not come back from the click's mouseup
    }
  });
  // A click on a quote above a sent message: back to the line's message, if it is in this chat.
  $('#chat').addEventListener('click', (e) => {
    const q = e.target.closest('.q-in');
    if (!q) return;
    const src = document.querySelector(`.msg[data-id="${CSS.escape(q.dataset.from || '')}"]`);
    if (src) src.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}

// ---------------------------------------------------------------- Plan first (owner's choice, 16 Dec 2026)
// With the Plan first switch on, Thiran grills the learner like the grilling skill: rounds of numbered questions, each with a
// recommended answer, then a milestone plan. Rounds show as plain answers; under the last one is the "Use your suggestion"
// button. The plan is a card with its milestones as a stepper, and the buttons Build step 1 and Change something.
const PLAN_RE = /^#{1,3}\s*Project plan\b/im;
const QUESTION_RE = /❓\s*\**Q\d+\b|(?:\*\*|(?:^|\n)\s*(?:[-*•#]+\s+|\d+[.)]\s+)?)Q\d+\b\**\s*[-–—:.)]/;

// The plan card, and its Milestones (one list, or several split by blank lines) as one stepper.
function paintPlanning(body, m) {
  if (!PLAN_RE.test(m.text)) return;
  body.classList.add('plan-card');
  for (const p of body.querySelectorAll(':scope > p')) {
    if (p.children.length === 1 && p.firstElementChild.tagName === 'STRONG' && p.textContent.trim() === p.firstElementChild.textContent.trim()) p.classList.add('plan-h');
  }
  const head = [...body.children].find((n) => /^(P|H[1-6])$/.test(n.tagName) && /^\s*Milestones\b/i.test(n.textContent));
  let list = head && head.nextElementSibling;
  if (!list || list.tagName !== 'OL') return;
  while (list.nextElementSibling && list.nextElementSibling.tagName === 'OL') {  // a blank line between milestones split the list
    list.append(...list.nextElementSibling.children);
    list.nextElementSibling.remove();
  }
  list.classList.add('steps');
  [...list.children].forEach((li, i) => {
    li.dataset.n = i + 1;
    // The AI sometimes writes the arrow as LaTeX ($\rightarrow$, $\to$) or as -> (real test, 16 Dec 2026). Never inside <code>.
    let html = '', cut = -1;
    li.innerHTML.split(/(<code>[\s\S]*?<\/code>)/).forEach((part, n) => {
      if (n % 2 === 0) {
        part = part.replace(/\$\s*\\(?:rightarrow|to)\s*\$|\s(?:-|=)&gt;\s/g, ' → ');
        if (cut < 0 && part.includes('→')) cut = html.length + part.indexOf('→');
      }
      html += part;
    });
    li.innerHTML = cut > 0 ? html.slice(0, cut).trimEnd() + '<span class="see">' + html.slice(cut) + '</span>' : html;
  });
}

// Under the last planning answer only: the buttons that answer for the learner.
function planChips(m) {
  if (!m.planFirst || m.streaming || m.error || !m.text || state.messages[state.messages.length - 1] !== m) return '';
  const chip = (attr, label, primary) => `<button type="button" class="plan-chip${primary ? ' primary' : ''}" ${attr}>${label}</button>`;
  if (PLAN_RE.test(m.text)) return '<div class="plan-chips">' + chip('data-plan="build"', 'Build step 1', true) + chip('data-plan="change"', 'Change something') + '</div>';
  if (QUESTION_RE.test(m.text)) return '<div class="plan-chips">' + chip('data-say="Use your suggestion"', 'Use your suggestion') + '</div>';
  return '';
}

function wirePlanning() {
  $('#chat').addEventListener('click', (e) => {
    const b = e.target.closest('.plan-chip');
    if (!b || state.busy) return;
    if (b.dataset.say) send(b.dataset.say, { planFirst: true });  // planning goes on even if the switch was turned off meanwhile
    else if (b.dataset.plan === 'build') {
      send('Build milestone 1 of the project plan.', { onSent: () => {  // planning is over: this answer builds, with circuit and code as usual
        state.settings.planFirst = false;
        saveSettings();
        $('#planToggle').checked = false;
      } });
    } else {
      clearPrediction();
      state.askNote = 'What should change?';
      state.planOnce = true;  // the next message goes out as planning, even with the switch off
      paintPlaceholder();
      $('#input').focus();
    }
  });
}

// ---------------------------------------------------------------- Copy, Edit and Rethink
// Under each message (owner, 2026-10-16; owner mode/design/step39-owner-page.html), shown on pointing or keyboard focus:
// Copy and Edit on the learner's own messages, Copy and Rethink on answers. Edit changes the message and sends it again
// from there; Rethink asks for a new answer to the same question. What came after that message is replaced.
const actButton = (act, icon, label) =>
  `<button type="button" class="mact" data-act="${act}"><svg class="i" aria-hidden="true"><use href="#${icon}"/></svg>${label}</button>`;
const MESSAGE_ACTS = '<div class="macts" role="group" aria-label="Your message">' + actButton('copy', 'i-copy', 'Copy') +
  actButton('edit', 'i-edit', 'Edit') + '</div>';

function messageAction(m, act, btn) {
  if (act === 'copy') {
    copyText(m.role === 'user' ? copyTextOf(m) : answerText(m)).then(() => {
      btn.lastChild.textContent = 'Copied';
      setTimeout(() => { btn.lastChild.textContent = 'Copy'; }, 1500);
    }, () => toast('Could not copy. Select the text instead.'));
  } else if (act === 'edit') editMessage(m);
  else if (act === 'rethink') rethink(m);
}

// The answer as it is shown: its words, and its code with the learner's own words in the blanks (never the answers).
function answerText(m) {
  const body = document.querySelector(`.msg[data-id="${m.id}"] .body`);
  if (!body) return (m.text || '').replace(BLANK_RE, '____');
  return [...body.children].map((n) => {
    if (!n.matches('.code')) return n.innerText.trim();
    const lang = (n.querySelector('.code-head span') || {}).textContent || '';
    return '```' + lang + '\n' + codeTextOf(n.querySelector('pre code')).replace(/\n$/, '') + '\n```';
  }).filter(Boolean).join('\n\n');
}

function editMessage(m) {
  if (state.busy) { toast('Wait until the answer is finished.'); return; }
  const el = document.querySelector(`.msg[data-id="${m.id}"]`);
  el.innerHTML = '<div class="edit-box"><textarea aria-label="Edit your message"></textarea><div class="row">' +
    '<button type="button" class="btn-small" data-edit="cancel">Cancel</button>' +
    '<button type="button" class="btn-small" data-edit="send">Send again</button></div></div>';
  const area = el.querySelector('textarea');
  area.value = m.text || '';
  area.style.height = Math.min(240, Math.max(70, area.scrollHeight + 4)) + 'px';
  area.focus();
  area.setSelectionRange(area.value.length, area.value.length);
  const go = () => resend(m, area.value);
  el.querySelector('[data-edit="cancel"]').addEventListener('click', () => paint(m));
  el.querySelector('[data-edit="send"]').addEventListener('click', go);
  area.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); } else if (e.key === 'Escape') { e.stopPropagation(); paint(m); }
  });
}

function rethink(m) {
  let q = state.messages.indexOf(m);
  while (q > 0 && !(state.messages[q].role === 'user' && !state.messages[q].kind)) q--;
  const question = state.messages[q];
  if (question && question.role === 'user' && !question.kind) resend(question, question.text);
}

function resend(m, text) {
  text = (text || '').trim();
  if (!text && !m.image && !quotesOf(m).length) return;
  if (state.busy) { toast('Wait until the answer is finished.'); return; }
  const engine = state.status && state.status.engine;
  if (!engine || engine.state !== 'ready') {
    toast(engine && engine.state === 'loading' ? 'The AI is still loading. Try again in a few seconds.' : engine && engine.state === 'error' ? "Thiran's brain did not start. The red note at the top says what to do." : 'The AI is not ready.');
    return;
  }
  const i = state.messages.indexOf(m);
  if (i < 0) return;
  const old = state.messages[i + 1];  // the answer being replaced: it was planning, or not
  const planFirst = !!(old && old.role === 'assistant' && old.planFirst);
  state.messages = state.messages.slice(0, i);
  renderAll();
  send(text, { image: m.image || null, quotes: m.quotes, planFirst });
}

// New text follows only while the reader is at the bottom. Scrolling up (to read the thinking or an
// earlier answer) pauses it until they scroll back down to the end.
let follow = true;
let lastTop = 0;
function watchScroll() {
  const s = $('#scroll');
  s.addEventListener('wheel', (e) => { if (e.deltaY < 0) follow = false; }, { passive: true });
  s.addEventListener('scroll', () => {
    if (s.scrollTop < lastTop - 2) follow = false;
    else if (s.scrollHeight - s.scrollTop - s.clientHeight < 30) follow = true;
    lastTop = s.scrollTop;
  }, { passive: true });
}

function scrollToBottom(force) {
  const s = $('#scroll');
  if (force) follow = true;
  if (state.view && state.view !== 'chat') return;  // an answer may finish while a page is open
  if (follow) { s.scrollTop = s.scrollHeight; lastTop = s.scrollTop; }
}

function updateComposer() {
  // An arrow, and a plain square while Thiran answers: it stops the answer (owner, 2026-10-16: no face animation).
  const btn = $('#sendBtn');
  btn.classList.toggle('busy', state.busy);
  btn.setAttribute('aria-label', state.busy ? 'Stop the answer' : 'Send');
  btn.title = state.busy ? 'Stop the answer' : 'Send (Enter)';
}

// ---------------------------------------------------------------- markdown (safe, small)

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function inline(s) {
  s = s.replace(BLANK_RE, '____'); // a blank in a sentence: never show the answer
  const codes = [];
  s = s.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
  s = esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__(.+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 <span class="link">($2)</span>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => '<code>' + esc(codes[+i]) + '</code>');
}

function dedent(lines) {
  const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)[0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(cut));
}

function renderList(items) {
  let html = '';
  const stack = [];
  for (const it of items) {
    while (stack.length && it.indent < stack[stack.length - 1].indent) html += '</li></' + stack.pop().tag + '>';
    const top = stack[stack.length - 1];
    if (!top || it.indent > top.indent) {
      const tag = it.ordered ? 'ol' : 'ul';
      html += '<' + tag + (it.ordered && it.num > 1 ? ` start="${it.num}"` : '') + '>';
      stack.push({ indent: it.indent, tag });
    } else {
      html += '</li>';
    }
    html += '<li>' + it.lines.map(inline).join('<br>');
  }
  while (stack.length) html += '</li></' + stack.pop().tag + '>';
  return html;
}

function markdown(src, codeFooter, autoBlanks, folded) {
  const lines = src.replace(/\r/g, '').split('\n');
  const para = [];
  let html = '';
  let i = 0;
  let block = 0;
  const flush = () => {
    if (para.length) html += '<p>' + para.map(inline).join('<br>') + '</p>';
    para.length = 0;
  };
  const splitRow = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    let m;

    if ((m = t.match(/^```\s*([\w+#-]*)/))) {
      flush();
      const lang = m[1];
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) buf.push(lines[i++]);
      i++;
      const code = dedent(buf).join('\n');
      if (lang.toLowerCase() === 'circuit') { block++; continue; } // the Lab's plan; shown as the "Practise in Lab" card instead
      const box = '<div class="code"><div class="code-head">' +
        `<span>${esc(lang || 'code')}</span><button class="copy" type="button">Copy</button></div>` +
        `<pre><code>${codeHtml(code, block, autoBlanks, lang)}</code></pre>${codeFooter ? codeFooter(lang, code, block) : ''}</div>`;
      html += folded && folded.has(block)
        ? `<details class="code-solution"><summary>${esc(folded.get(block))}</summary>${box}</details>`
        : box;
      block++;
      continue;
    }
    if (!t) { flush(); i++; continue; }
    if ((m = t.match(/^(#{1,6})\s+(.*)$/))) {
      flush();
      const level = Math.min(5, m[1].length + 2);
      html += `<h${level}>${inline(m[2])}</h${level}>`;
      i++;
      continue;
    }
    if (/^([-*_])\1{2,}$/.test(t.replace(/\s/g, ''))) { flush(); html += '<hr>'; i++; continue; }
    if (t.startsWith('>')) {
      flush();
      const buf = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) buf.push(lines[i++].trim().replace(/^>\s?/, ''));
      html += '<blockquote>' + markdown(buf.join('\n')) + '</blockquote>';
      continue;
    }
    if (t.startsWith('|') && i + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[i + 1].trim())) {
      flush();
      const head = splitRow(lines[i]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(splitRow(lines[i++]));
      html += '<div class="table"><table><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('') +
        '</tr></thead><tbody>' + rows.map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') +
        '</tbody></table></div>';
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      flush();
      const items = [];
      while (i < lines.length) {
        const li = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (li) {
          items.push({ indent: li[1].replace(/\t/g, '    ').length, ordered: /\d/.test(li[2]), num: parseInt(li[2], 10), lines: [li[3]] });
          i++;
        } else if (items.length && /^\s{2,}\S/.test(lines[i]) && !lines[i].trim().startsWith('```')) {
          items[items.length - 1].lines.push(lines[i].trim());
          i++;
        } else break;
      }
      html += renderList(items);
      continue;
    }
    para.push(t);
    i++;
  }
  flush();
  return html;
}

// ---------------------------------------------------------------- photos

function shrinkImage(file, maxSide) {
  // Phone photos are huge; the AI only needs about 1000 pixels to read a circuit.
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image.')); };
    img.src = url;
  });
}

async function onPhotoChosen() {
  const file = $('#photoInput').files[0];
  $('#photoInput').value = '';
  if (!file) return;
  try {
    state.pendingImage = await shrinkImage(file, 1024);
    $('#previewImg').src = state.pendingImage;
    $('#preview').hidden = false;
    $('#input').focus();
  } catch (e) {
    toast(e.message);
  }
}

function clearPhoto() {
  state.pendingImage = null;
  $('#preview').hidden = true;
  $('#previewImg').removeAttribute('src');
}

// ---------------------------------------------------------------- settings + storage

function slimMessages() {
  return state.messages.slice(-100).map((m) => {
    const copy = Object.assign({}, m);
    if (copy.image) { delete copy.image; copy.hadImage = true; }
    return copy;
  });
}

function save() {
  store.set('messages', slimMessages());
  clearTimeout(state.syncTimer);
  state.syncTimer = setTimeout(syncChat, 1500);
}

async function syncChat() {
  // Keep a text copy of this chat on the laptop (data/chats): it feeds Recent chats.
  if (!state.settings.saveOnLaptop || !state.messages.length || !state.code) return false;
  if (!state.chatId) { state.chatId = uid(); store.set('chatId', state.chatId); }
  try {
    const res = await api('/api/save-chat', { id: state.chatId, messages: slimMessages() });
    if (res.ok) refreshSidebar();  // the chat appears (or moves up) under Recent chats
    return res.ok;
  } catch {
    return false; // laptop offline: try next time
  }
}

// Save right now instead of waiting for the timer (before switching or starting a chat).
async function flushSync() {
  clearTimeout(state.syncTimer);
  return syncChat();
}

// ---------------------------------------------------------------- chat history (saved on the laptop)

function savedLabel(saved) {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)/.exec(saved || '');
  if (!m) return '';
  const d = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return 'Today ' + time;
  const day = d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  return day + ' ' + time;
}

// ---------------------------------------------------------------- sidebar (owner's choice: the dashboard sidebar,
// rebuilt in Thiran's own code): area switcher, search, new chat, Improve Thiran, recent chats, Settings, Lock.

const narrowScreen = () => matchMedia('(max-width: 760px)').matches;
let recentChats = [];
const openFolds = new Set(['today']);  // Today starts open, Yesterday and Earlier folded

// On a computer the side menu folds to a strip of icons (owner's choice, design/previews/step14b-folding-menu.html):
// folded at every start; one click on the strip, or the menu button, opens it; the menu button folds it again.
// Narrow screens keep the drawer.
function setSidebar(open) {
  const narrow = narrowScreen();
  $('#app').classList.toggle('rail', !narrow && !open);
  $('#app').classList.toggle('side-closed', narrow && !open);
  $('#sidebar').inert = narrow && !open;  // hidden: out of the Tab order too (owner's keyboard test, 2026-10-17)
  $('#recentChats').inert = !narrow && !open;  // the narrow rail hides the chats
  $('#sideScrim').hidden = !(open && narrow);
  $('#panelBtn').setAttribute('aria-expanded', String(open));
  if (open && !narrow && work.open && !roomForBoth()) closeWork();  // a small window: one side panel at a time
}
const sidebarIsOpen = () => !$('#app').classList.contains(narrowScreen() ? 'side-closed' : 'rail');
const closeSidebarOnPhone = () => { if (narrowScreen()) setSidebar(false); };

// "What I want to learn" in one click: Automatic (each question decides) or an area kept for this chat.
// The area and board this chat is on now: the last question's, or what Automatic / the hand pick gives an empty chat.
function chatPrev() {
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const m = state.messages[i];
    if (m.kind || !m.board) continue;
    const area = m.area || (m.role === 'assistant' ? AreaPick.areaOfBoard(m.board) : '');  // an older chat keeps only the board
    if (!area) continue;
    const boards = (((state.status && state.status.areas) || []).find((a) => a.key === area) || {}).boards || [];
    return { area, board: state.boardNow && boards.includes(state.boardNow) ? state.boardNow : m.board };
  }
  return null;
}

function areaFor(text) {
  const st = state.status;
  const earlier = state.messages.filter((m) => m.role === 'user' && !m.kind).map((m) => m.text || '');
  return AreaPick.decide({ text, earlier, prev: chatPrev(), pick: state.pick,
    areas: ((st && st.areas) || []).map((a) => ({ key: a.key, boards: a.boards })),
    arduinoBoard: state.settings.arduinoBoard, learnerBoard: state.settings.board });
}

function chatNow() {
  const prev = chatPrev();
  return state.pick === 'auto' && prev ? prev : areaFor('');
}

function renderAreaSwitch() {
  const st = state.status;
  const areas = (st && st.areas) || [];
  const now = chatNow();
  const auto = state.pick === 'auto' || (areas.length > 0 && !areas.some((a) => a.key === state.pick));
  const area = areas.find((a) => a.key === now.area) || areas[0];
  const board = boardInfo(now.board);
  $('#areaName').textContent = auto ? 'Automatic' : area ? area.name : '';
  $('#boardName').textContent = board ? board.name : '';
  $('#areaMenu').innerHTML = `<button type="button" role="menuitemradio" data-area="auto" aria-checked="${auto}">Automatic` +
    '<small>picks from your question</small></button><div class="area-sep"></div>' +
    areas.map((a) => `<button type="button" role="menuitemradio" data-area="${esc(a.key)}" ` +
    `aria-checked="${!auto && a.key === state.pick}">${esc(a.name)}</button>`).join('') +
    '<div class="area-hint">Picking an area keeps it for this chat. A new chat starts on Automatic.</div>';
}

function setArea(key) {
  const area = ((state.status && state.status.areas) || []).find((a) => a.key === key);
  if (!area && key !== 'auto') return;
  state.pick = key;
  store.set('pick', key);
  if (state.chatId) {  // the hand pick belongs to this chat at once, even before its next question
    const picks = store.get('picks', {});
    delete picks[state.chatId];
    picks[state.chatId] = key;
    const ids = Object.keys(picks);
    if (ids.length > 300) delete picks[ids[0]];  // the oldest pick goes
    store.set('picks', picks);
  }
  if (state.status) renderStatus();
  if (state.view === 'settings') showBoards();  // "My board" follows the area
  toggleAreaMenu(false);
}

function toggleAreaMenu(open) {
  const box = $('#areaSwitch');
  const now = open === undefined ? !box.classList.contains('open') : open;
  box.classList.toggle('open', now);
  $('#areaMenu').inert = !now;
  $('#areaBtn').setAttribute('aria-expanded', String(now));
}

// The title shown above the chat: the chat's first real question.
function chatTitle() {
  const first = state.messages.find((m) => m.role === 'user' && !m.kind && ownWords(m).trim());
  return first ? ownWords(first).trim().replace(/\s+/g, ' ').slice(0, 70) : 'New chat';
}

// Settings and Improve Thiran are pages in the main area; 'chat' brings the chat back where it was.
function showView(view) {
  const from = state.view || 'chat';
  if (from === view) return;
  if (from === 'chat') state.chatScroll = $('#scroll').scrollTop;
  state.view = view;
  if (view !== 'chat' && work.open) closeWork();
  $('#pageSettings').hidden = view !== 'settings';
  $('#pageImprove').hidden = view !== 'improve';
  $('#pageLog').hidden = view !== 'log';
  $('.app').classList.toggle('page-mode', view !== 'chat');
  $('#app').classList.toggle('page-open', view !== 'chat');
  $('#settingsBtn').classList.toggle('active', view === 'settings');
  $('#improveBtn').classList.toggle('active', view === 'improve');
  $('#scroll').scrollTop = view === 'chat' ? state.chatScroll || 0 : 0;
  paintNav();
  navNote();
}

// Improve Thiran's details are folds, one open at a time (owner, 2026-10-16). name: open it ('' closes all);
// toggle: close it when it is open already.
function showImproveTab(name, toggle = false) {
  const open = toggle && store.get('improveTab', '') === name ? '' : name || '';
  document.querySelectorAll('#pageImprove .op-fold').forEach((t) => t.setAttribute('aria-expanded', String(t.dataset.tab === open)));
  document.querySelectorAll('#pageImprove .tab-panel').forEach((p) => { p.hidden = p.dataset.panel !== open; });
  store.set('improveTab', open);
  if (state.view !== 'improve') return;
  if (open === 'share') renderSend();  // fresh reports and rules each time
  if (open === 'night' && state.night) renderNightReport(state.night);  // built when opened
}

// For add-ons (the owner's own, a helper pass): a fold of their own among the details, before another one.
// Returns its panel and a way to set the one-line summary on its head.
function addImproveFold(name, title, before) {
  const head = document.createElement('button');
  Object.assign(head, { type: 'button', className: 'tab op-fold', id: `tab-${name}` });
  head.dataset.tab = name;
  head.setAttribute('aria-expanded', 'false');
  head.setAttribute('aria-controls', `panel-${name}`);
  head.innerHTML = '<b></b><span class="op-sum"></span><svg class="i op-chev" aria-hidden="true"><use href="#i-chev"/></svg>';
  head.querySelector('b').textContent = title;
  const panel = document.createElement('div');
  Object.assign(panel, { className: 'tab-panel op-panel', id: `panel-${name}`, hidden: true });
  panel.dataset.panel = name;
  const ref = before ? document.querySelector(`#pageImprove .op-fold[data-tab="${before}"]`) : null;
  if (ref) ref.before(head, panel); else $('#opFolds').append(head, panel);
  head.addEventListener('click', () => showImproveTab(name, true));
  if (store.get('improveTab', '') === name && state.view === 'improve') showImproveTab(name);
  return { head, panel, summary: (text) => { head.querySelector('.op-sum').textContent = text; } };
}

// The numbers at the top: asked every 3 seconds while the page is open and the window is in view (owner, 2026-10-16:
// transparent; speed first, so the server reuses its reading and nothing else is drawn).
const sys = { timer: 0, run: 0 };
const gb = (b) => (b == null ? '–' : (b / 1073741824).toFixed(1));
const size = (b) => (b == null ? '–' : b < 1073741824 ? `${Math.round(b / 1048576)} MB` : `${gb(b)} GB`);  // small shares in MB

async function pollStats() {
  clearTimeout(sys.timer);
  const run = ++sys.run;  // a newer call takes over: one chain of readings, never two
  if (state.view !== 'improve') return;
  if (!document.hidden) {
    try {
      const d = await (await api('/api/system', {})).json();
      if (run === sys.run && !d.error) paintStats(d);
    } catch (e) { /* the next try */ }
  }
  if (run === sys.run && state.view === 'improve') sys.timer = setTimeout(pollStats, 3000);
}

function statCell(key, value, unit, sub, meter) {
  return `<div class="op-stat"><div class="k">${key}</div><div class="v">${esc(value)}${unit ? ` <small>${esc(unit)}</small>` : ''}</div>` +
    (meter != null ? `<div class="op-meter${meter > 85 ? ' high' : ''}"><i style="width:${Math.min(100, Math.max(0, meter)).toFixed(0)}%"></i></div>` : '') +
    `<div class="s">${esc(sub)}</div></div>`;
}

function paintStats(d) {
  const b = d.brain || {}, m = d.machine || {}, ram = m.ram || {}, card = m.card || {}, a = d.answer || {}, now = d.now || {};
  $('#opWhere').textContent = `this computer · Thiran AI ${d.version || ''}`;
  const brainState = { ready: 'loaded', loading: 'loading…', error: 'stopped: see Needs you' }[b.state]
    || (now.hidden ? 'not loaded: the window waits by the clock' : 'not loaded');
  const otherCard = card.used != null && card.thiran != null ? Math.max(0, card.used - card.thiran) : null;
  const nowSub = now.running ? (now.since ? `since ${clock(now.since)} · Stop ends it, finished work is kept` : 'stops by itself when you are back')
    : now.resting ? 'the computer rests: practice may start' : 'the computer is in use: practice waits until it rests';
  $('#opStats').innerHTML = [
    statCell('Brain', b.name || '–', '', `${b.model || ''}${b.model ? ' · ' : ''}${brainState}`),
    statCell('Graphics memory', `${gb(card.used)} / ${gb(card.total)}`, 'GB',
      card.thiran != null ? `Thiran ${size(card.thiran)} · other programs ${size(otherCard)}` : 'Thiran’s share unknown here',
      card.used != null && card.total ? 100 * card.used / card.total : null),
    statCell('Thiran’s RAM', ...(ram.thiran == null ? ['–', ''] : size(ram.thiran).split(' ')),
      `of ${gb(ram.total)} GB · the computer uses ${gb(ram.used)} GB in all`,
      ram.thiran != null && ram.total ? 100 * ram.thiran / ram.total : null),
    statCell('Speed', a.speed ? String(a.speed) : '–', a.speed ? 'tok/s' : '',
      a.speed ? `last answer${a.first != null ? ` · first word after ${a.first} s` : ''}` : 'no answer since Thiran started'),
    statCell('Now', now.running ? now.what : 'Idle', '', nowSub),
    statCell('Graphics card', card.temp != null ? String(Math.round(card.temp)) : '–', card.temp != null ? '°C' : '',
      [card.load != null ? `${Math.round(card.load)}% busy` : '', card.name || ''].filter(Boolean).join(' · ') || 'not readable on this card'),
  ].join('');
  renderData(d.data || {});
}

function renderData(x) {
  const mb = (n) => (n == null ? '–' : `${(n / 1048576).toFixed(1)} MB`);
  $('#sumData').textContent = `library ${x.questions ?? '–'} questions · ${mb(x.library_bytes)} · ${x.chats ?? 0} chats`;
  $('#opData').innerHTML = `<thead><tr><th>What</th><th class="n">How much</th></tr></thead><tbody><tr><td>Practice library</td><td class="n">${x.questions ?? '–'} questions · ${x.answers ?? '–'} answers · ` +
    `${x.runs ?? '–'} practice runs · ${mb(x.library_bytes)}</td></tr>` +
    `<tr><td>Chats on this computer</td><td class="n">${x.chats ?? 0} chats · ${mb(x.chat_bytes)}</td></tr></tbody>`;
}

// ---------------------------------------------------------------- Your log
// A year of learning as a heat map that folds up into a skyline, and a few numbers that motivate: the learner's, how
// they are doing, what Thiran did for them; no timestamps (owner, 2026-10-12, design/previews/step33-learning-
// skyline.html). Our own canvas drawing; the shades are the calendar's, with a visible shade for empty days.

const sky = { days: [], weeks: 0, max: 1, t: 0, goal: 1, raf: 0, last: 0, W: 0, active: -1, quads: [] };
const SKY_DATE = new Intl.DateTimeFormat([], { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const SKY_MONTH = new Intl.DateTimeFormat([], { month: 'short', timeZone: 'UTC' });

async function openLog() {
  showView('log');
  let data;
  try {
    data = await (await api('/api/log', {})).json();
  } catch (e) {
    return;
  }
  renderLog(data);
}

function renderLog(data) {
  const DAY = 86400000;
  const end = Date.parse(data.today + 'T00:00:00Z');
  const counts = new Map((data.days || []).map((d) => [d.date, d.n]));
  const first = end - 364 * DAY - new Date(end - 364 * DAY).getUTCDay() * DAY;  // a Sunday: rows are weekdays
  sky.days = [];
  for (let t = first, k = 0; t <= end; t += DAY, k++) {
    sky.days.push({ t, n: counts.get(new Date(t).toISOString().slice(0, 10)) || 0, week: Math.floor(k / 7), day: k % 7 });
  }
  sky.weeks = sky.days[sky.days.length - 1].week + 1;
  sky.max = Math.max(1, ...sky.days.map((d) => d.n));
  const bounds = [Math.ceil(sky.max * 0.25), Math.ceil(sky.max * 0.5), Math.ceil(sky.max * 0.75)];  // as the calendar
  sky.days.forEach((d) => { d.level = d.n <= 0 ? 0 : d.n <= bounds[0] ? 1 : d.n <= bounds[1] ? 2 : d.n <= bounds[2] ? 3 : 4; });

  const total = sky.days.reduce((s, d) => s + d.n, 0);
  const today = sky.days[sky.days.length - 1].n > 0;
  let streak = 0;
  for (let i = sky.days.length - (today ? 1 : 2); i >= 0 && sky.days[i].n > 0; i--) streak++;  // today is not over yet
  let longest = 0;
  let run = 0;
  for (const d of sky.days) { run = d.n > 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  $('#logTotal').textContent = total.toLocaleString();
  $('#logTotalWord').textContent = total === 1 ? 'question' : 'questions';
  const cheer = $('#logCheer');
  cheer.textContent = '';
  const strong = document.createElement('strong');
  if (streak > 1 && today) {
    strong.textContent = `${streak} days in a row.`;
    cheer.append(strong, ` Come back tomorrow to make it ${streak + 1}.`);
  } else if (streak > 0) {
    strong.textContent = today ? 'You learned today.' : `${streak} day${streak > 1 ? 's' : ''} in a row.`;
    cheer.append(strong, today ? ' Come back tomorrow to start a run.' : ` One question today makes it ${streak + 1}.`);
  } else {
    // Only a learner with no questions yet starts from one (owner's review, 2026-10-17).
    strong.textContent = total ? `${total.toLocaleString()} question${total === 1 ? '' : 's'} so far.` : 'Every maker starts with one question.';
    cheer.append(strong, total ? ' Ask one today to start a new run.' : ' Ask one today.');
  }

  const b = data.blanks || {};
  const lab = data.lab || {};
  const tt = data.thiran || {};
  const words = (n, one, many) => (n === 1 ? one : many);
  const tried = (b.first || 0) + (b.later || 0) + (b.shown || 0);
  const doing = [];
  // A percentage only once the learner has really tried; before that, what they worked through (motivating, not 0%).
  if ((b.first || 0) + (b.later || 0)) {
    doing.push([`${Math.round((100 * (b.first || 0)) / tried)}%`, 'blanks right the first time', `${b.first || 0} of ${tried}`]);
  } else if (b.right) doing.push([b.right, words(b.right, 'blank filled in right', 'blanks filled in right')]);
  else if (b.shown) doing.push([b.shown, words(b.shown, 'blank worked through', 'blanks worked through'), 'try one before you look']);
  if (b.later) doing.push([b.later, words(b.later, 'blank right after another try', 'blanks right after another try'), 'you kept going']);
  if (lab.started) doing.push([`${lab.done || 0} of ${lab.started}`, 'circuits built right in the Practice Lab']);
  tiles('#logYou', [[total, words(total, 'question asked', 'questions asked')],
    [streak, words(streak, 'day in a row now', 'days in a row now')], [longest, 'longest run of days'],
    [data.chats || 0, words(data.chats || 0, 'chat with Thiran', 'chats with Thiran')]]);
  tiles('#logDoing', doing.length ? doing : [['–', 'fill in blanks and build circuits in the Practice Lab to see it here']]);
  tiles('#logThiran', [[tt.checked || 0, words(tt.checked || 0, 'sketch checked', 'sketches checked'),
    tt.checked ? `${tt.checked_ok || 0} compiled` : ''], [tt.circuits || 0, words(tt.circuits || 0, 'circuit drawn', 'circuits drawn')],
    [tt.fixed || 0, words(tt.fixed || 0, 'mistake caught and fixed', 'mistakes caught and fixed')]]);

  sky.active = -1;
  sky.t = 0;  // it opens flat, then folds up into the skyline (or stays flat, as last chosen)
  sky.goal = store.get('skyView', 'sky') === 'sky' ? 1 : 0;
  paintSkySwitch();
  skyDraw();
  setTimeout(skyKick, 300);
}

function tiles(sel, rows) {
  const box = $(sel);
  box.style.setProperty('--cols', rows.length);
  box.replaceChildren(...rows.map(([value, label, small]) => {
    const tile = document.createElement('div');
    tile.className = 'tile';
    const b = document.createElement('b');
    b.textContent = typeof value === 'number' ? value.toLocaleString() : value;
    const span = document.createElement('span');
    span.textContent = label;
    tile.append(b, span);
    if (small) {
      const s = document.createElement('small');
      s.textContent = small;
      tile.append(s);
    }
    return tile;
  }));
}

const skyEase = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const skyHeight = (d) => (d.n > 0 ? 0.35 + Math.pow(d.n / sky.max, 0.8) * 6.2 : 0.2);  // an empty day: a low slab

function skyShades() {
  const css = getComputedStyle(document.documentElement);
  const rgb = (v) => { const h = v.trim().replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
  return [rgb(css.getPropertyValue('--color-empty-day') || '#2c2c2c'),
    ...[1, 2, 3, 4].map((i) => rgb(css.getPropertyValue(`--color-calendar-${i}`) || '#5fb8a5'))];
}

function skyDraw() {
  const canvas = $('#sky');
  const stage = $('#skyStage');
  const W = sky.W;
  if (!W || !sky.days.length) return;
  const ctx = canvas.getContext('2d');
  const e = skyEase(sky.t);
  const yaw = (e * Math.PI) / 4;                         // 0° from above, 45° from the corner
  const elev = Math.PI / 2 - e * (Math.PI / 2 - 0.62);  // straight down, then about 35°
  const cy = Math.cos(yaw), sy = Math.sin(yaw), se = Math.sin(elev), ce = Math.cos(elev);
  const H = Math.round((W * 7.6 / sky.weeks + 22) * (1 - e) + Math.min(W * 0.5, 340) * e);
  stage.style.height = H + 'px';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const shades = skyShades();
  const size = 0.8 + 0.08 * e;
  const off = (1 - size) / 2;
  const P = (x, y, z) => [x * cy - y * sy, (x * sy + y * cy) * se - z * ce];
  let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
  for (const d of sky.days) {
    for (const [x, y, z] of [[d.week, d.day, 0], [d.week + 1, d.day + 1, 0], [d.week, d.day + 1, skyHeight(d) * e],
      [d.week + 1, d.day, skyHeight(d) * e]]) {
      const [px, py] = P(x, y, z);
      minx = Math.min(minx, px); maxx = Math.max(maxx, px); miny = Math.min(miny, py); maxy = Math.max(maxy, py);
    }
  }
  const top = 18 * (1 - e) + 8;
  const s = Math.min((W - 12) / (maxx - minx), (H - top - 6) / (maxy - miny));
  const ox = (W - (maxx - minx) * s) / 2 - minx * s;
  const oy = top - miny * s;
  const S = (x, y, z) => { const [px, py] = P(x, y, z); return [ox + px * s, oy + py * s]; };
  const fill = (c, k) => `rgb(${Math.round(c[0] * k)},${Math.round(c[1] * k)},${Math.round(c[2] * k)})`;
  const poly = (q, color, r = 0) => {
    ctx.beginPath();
    if (r > 0.4) {
      ctx.moveTo((q[3][0] + q[0][0]) / 2, (q[3][1] + q[0][1]) / 2);
      for (let k = 0; k < 4; k++) ctx.arcTo(q[k][0], q[k][1], q[(k + 1) % 4][0], q[(k + 1) % 4][1], r);
    } else {
      ctx.moveTo(q[0][0], q[0][1]);
      for (let k = 1; k < 4; k++) ctx.lineTo(q[k][0], q[k][1]);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  // The bars rise in a wave, the oldest week first; the nearest are drawn last.
  const order = sky.days.map((d, i) => i).sort((a, b) =>
    (sky.days[a].week * sy + sky.days[a].day * cy) - (sky.days[b].week * sy + sky.days[b].day * cy));
  sky.quads = [];
  for (const i of order) {
    const d = sky.days[i];
    const wait = (d.week / Math.max(1, sky.weeks - 1)) * 0.38;
    const rise = skyEase(Math.max(0, Math.min(1, (sky.t - wait) / 0.62)));
    const z = rise * skyHeight(d) * e + (i === sky.active ? 0.5 * e : 0);
    const x0 = d.week + off, y0 = d.day + off, x1 = x0 + size, y1 = y0 + size;
    const topQ = [S(x0, y0, z), S(x1, y0, z), S(x1, y1, z), S(x0, y1, z)];
    let c = shades[d.level];
    if (i === sky.active) c = c.map((v) => v + (255 - v) * 0.25);
    if (e > 0.02 && z > 0.05) {
      poly([S(x0, y1, 0), S(x1, y1, 0), S(x1, y1, z), S(x0, y1, z)], fill(c, 0.8));
      poly([S(x1, y0, 0), S(x1, y1, 0), S(x1, y1, z), S(x1, y0, z)], fill(c, 0.62));
    }
    poly(topQ, fill(c, 1), e < 0.5 ? (2.5 * (1 - e * 2) * s) / 14 : 0);
    if (i === sky.active) {
      ctx.strokeStyle = 'rgba(242,242,242,.85)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    sky.quads.push([i, topQ]);
  }
  if (e < 0.6) {  // month names along the top while flat; they fade as it folds up
    ctx.globalAlpha = 1 - e / 0.6;
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--color-muted').trim() || '#a3a3a3';
    ctx.font = '11px "EB Garamond", Georgia, serif';
    let edge = -1;
    for (const d of sky.days) {
      if (d.day === 0 && new Date(d.t).getUTCDate() <= 7) {
        const [x, y] = S(d.week + off, -0.2, 0);
        if (x > edge) { ctx.fillText(SKY_MONTH.format(d.t), x, y - 4); edge = x + 30; }
      }
    }
    ctx.globalAlpha = 1;
  }
  skyTip();
}

function skyTip() {
  const tip = $('#skyTip');
  const q = sky.quads.find(([i]) => i === sky.active);
  if (!q) { tip.classList.remove('open'); return; }
  const d = sky.days[sky.active];
  tip.textContent = `${d.n ? d.n + (d.n === 1 ? ' question' : ' questions') : 'No questions'} · ${SKY_DATE.format(d.t)}`;
  const xs = q[1].map((p) => p[0]);
  const ys = q[1].map((p) => p[1]);
  tip.style.left = Math.min(sky.W - 70, Math.max(70, (Math.min(...xs) + Math.max(...xs)) / 2)) + 'px';
  tip.style.top = Math.min(...ys) + 'px';
  tip.classList.add('open');
}

function skyStep(now) {
  sky.raf = 0;
  const dt = Math.min(0.05, (now - sky.last) / 1000 || 0);
  sky.last = now;
  if (sky.t !== sky.goal) {
    sky.t = sky.goal > sky.t ? Math.min(sky.goal, sky.t + dt / 1.3) : Math.max(sky.goal, sky.t - dt / 1.3);
    sky.raf = requestAnimationFrame(skyStep);
  }
  skyDraw();
}

function skyKick() {
  if (sky.raf || state.view !== 'log') return;
  sky.last = performance.now();
  sky.raf = requestAnimationFrame(skyStep);
}

function paintSkySwitch() {
  const buttons = [...document.querySelectorAll('.sky-switch button')];
  buttons.forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.view === 'sky') === (sky.goal === 1))));
  const on = buttons.find((b) => b.getAttribute('aria-pressed') === 'true');
  const knob = $('.sky-switch .knob');
  if (on && on.offsetWidth) {
    knob.style.setProperty('--w', on.offsetWidth + 'px');
    knob.style.setProperty('--x', on.offsetLeft - 3 + 'px');
  }
}

function initSky() {
  const canvas = $('#sky');
  const inside = (q, x, y) => {
    let sign = 0;
    for (let k = 0; k < 4; k++) {
      const [ax, ay] = q[k];
      const [bx, by] = q[(k + 1) % 4];
      const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
      if (Math.abs(c) < 1e-9) continue;
      if (!sign) sign = Math.sign(c);
      else if (Math.sign(c) !== sign) return false;
    }
    return !!sign;
  };
  canvas.addEventListener('pointermove', (ev) => {
    const r = canvas.getBoundingClientRect();
    const x = ev.clientX - r.left;
    const y = ev.clientY - r.top;
    let hit = -1;
    for (let k = sky.quads.length - 1; k >= 0; k--) if (inside(sky.quads[k][1], x, y)) { hit = sky.quads[k][0]; break; }
    if (hit !== sky.active) { sky.active = hit; skyDraw(); }
  });
  canvas.addEventListener('pointerleave', () => { sky.active = -1; skyDraw(); });
  canvas.addEventListener('blur', () => { sky.active = -1; skyDraw(); });
  canvas.addEventListener('keydown', (ev) => {  // the arrow keys walk the days: up and down a day, left and right a week
    const moves = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
    if (ev.key === 'Escape') { sky.active = -1; skyDraw(); return; }
    if (!(ev.key in moves) || !sky.days.length) return;
    ev.preventDefault();
    sky.active = Math.max(0, Math.min(sky.days.length - 1, (sky.active < 0 ? sky.days.length - 1 : sky.active) + moves[ev.key]));
    skyDraw();
  });
  document.querySelectorAll('.sky-switch button').forEach((b) => b.addEventListener('click', () => {
    sky.goal = b.dataset.view === 'sky' ? 1 : 0;
    store.set('skyView', b.dataset.view);
    paintSkySwitch();
    skyKick();
  }));
  new ResizeObserver(() => {
    sky.W = Math.round($('#skyStage').clientWidth);
    paintSkySwitch();
    skyDraw();
  }).observe($('#skyStage'));
}

// ---------------------------------------------------------------- Current code and current board
// Two buttons on the right of the chat open a side panel with the newest code or the newest circuit (owner,
// design/previews/step34-current-code-circuit.html). The panel mirrors the chat: blanks are filled in there, and a
// circuit the learner has not opened yet stays folded (learn by doing).

const work = { open: null, src: null, key: '' };  // open: 'code' or 'board'

// The newest finished code box in the chat (not a folded solution copy, not a circuit plan).
function currentCode() {
  const els = [...document.querySelectorAll('#chat .msg.assistant')];
  for (let k = els.length - 1; k >= 0; k--) {
    const m = state.messages.find((x) => x.id === els[k].dataset.id);
    if (!m || m.streaming || m.error) continue;
    const boxes = [...els[k].querySelectorAll('.body .code')].filter((c) => {
      const lang = (c.querySelector('.code-head span') || {}).textContent || '';
      return !c.closest('details.code-solution') && c.querySelector('pre code') && (lang === 'code' || CODE_LANGS.test(lang));
    });
    if (boxes.length) return { m, el: els[k], box: boxes[boxes.length - 1] };
  }
  return null;
}

// The newest circuit, and the answer that first drew it (the same circuit is not drawn again in the chat).
function currentBoard() {
  const planOf = (x) => (x.role === 'assistant' && !x.streaming && !x.error && !x.declined && !forOtherBoard(x)
    ? Lab.findCircuitText(x.text || '') || derivedPlan(x) : null);
  for (let j = state.messages.length - 1; j >= 0; j--) {
    const plan = planOf(state.messages[j]);
    if (!plan) continue;
    const key = circuitKey(plan);
    let shown = state.messages[j];
    for (let i = j - 1; i >= 0; i--) {
      if (state.messages[i].role !== 'assistant') continue;
      const p = planOf(state.messages[i]);
      if (!p || circuitKey(p) !== key) break;
      shown = state.messages[i];
    }
    return { m: state.messages[j], shown, plan };
  }
  return null;
}

function fromWords(m) {
  const later = state.messages.slice(state.messages.indexOf(m) + 1).filter((x) => !(x.role === 'user' && x.kind)).length;
  return later ? `From Thiran's answer, ${later} message${later > 1 ? 's' : ''} up` : "From Thiran's latest answer";
}

function updateWork() {
  const code = currentCode();
  const board = currentBoard();
  $('#railCode').hidden = !code;
  $('#railBoard').hidden = !board;
  $('#workRail').hidden = !code && !board;
  $('.app').classList.toggle('has-rail', !!(code || board));
  if ((work.open === 'code' && !code) || (work.open === 'board' && !board)) closeWork();
  else if (work.open) renderWork(code, board);
}

let workFrame = 0;
function scheduleWork() {
  cancelAnimationFrame(workFrame);
  workFrame = requestAnimationFrame(updateWork);
}

function renderWork(code = currentCode(), board = currentBoard()) {
  const body = $('#workBody');
  if (work.open === 'code' && code) {
    $('#workTitle').textContent = 'Current code';
    $('#workFrom').textContent = fromWords(code.m);
    const inputs = [...code.box.querySelectorAll('input.blank')];
    // Drawn again only when the code or what is typed in its blanks changed (not on every chunk while one streams).
    const key = 'code:' + code.m.id + ':' + code.box.textContent.length + ':' + inputs.map((i) => i.value + i.className).join('|');
    if (work.key !== key) {
      work.key = key;
      const clone = code.box.cloneNode(true);
      clone.querySelectorAll('.blank-bar').forEach((bar) => bar.remove());  // Check and Show the answer live in the chat
      clone.querySelectorAll('input.blank').forEach((input, k) => {
        input.value = inputs[k] ? inputs[k].value : '';
        input.readOnly = true;
        input.tabIndex = -1;
      });
      const top = body.scrollTop;
      body.replaceChildren(clone);
      if (inputs.some((i) => !i.classList.contains('ok') && !i.classList.contains('shown'))) {
        const note = document.createElement('p');
        note.className = 'work-note';
        note.textContent = 'Fill in the blanks in the chat; they show here too.';
        body.append(note);
      }
      body.scrollTop = top;
    }
    work.src = code;
  } else if (work.open === 'board' && board) {
    $('#workTitle').textContent = 'Current board';
    $('#workFrom').textContent = fromWords(board.m);
    const hidden = pictureHidden(board.shown);
    const key = 'board:' + (hidden ? 'hidden:' : '') + board.plan + ':' + $('#workPanel').style.getPropertyValue('--work-w');
    if (work.key !== key) {
      work.key = key;
      if (hidden) {
        body.innerHTML = '<div class="pic-reveal"><span><svg class="i-line" aria-hidden="true"><use href="#i-image"/></svg>' +
          'Try building it from the steps first.</span><button type="button" class="pic-open work-show">Show the finished circuit</button></div>';
      } else {
        const host = document.createElement('div');
        host.className = 'pic-host';
        body.replaceChildren(host);
        const i = state.messages.indexOf(board.shown);
        const asked = state.messages.slice(0, i).reverse().find((x) => x.role === 'user' && !x.kind);
        Lab.picture(host, board.plan, asked ? asked.text.slice(0, 70) : '');
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'btn-ghost work-lab';
        go.textContent = 'Open in the Practice Lab';
        body.append(go);
      }
    }
    work.src = board;
  }
}

// The left sidebar's widths (app.css .side): read from here, not measured, because it may be sliding right now.
const SIDE_W = { open: 264, rail: 68 };
const sideRoom = () => (narrowScreen() ? 0 : sidebarIsOpen() ? SIDE_W.open : SIDE_W.rail);  // floats over the chat when narrow
// Room for both side panels and a 480 px chat (this panel at its smallest)? If not, only one side opens (owner,
// 2026-10-12): opening this panel folds the sidebar to its icons, and opening the sidebar closes this panel.
const roomForBoth = () => $('#app').clientWidth - SIDE_W.open - 360 >= 480;
const foldSideIfNoRoom = () => { if (!narrowScreen() && sidebarIsOpen() && !roomForBoth()) setSidebar(false); };

// w: the width the learner dragged to, or 0 for the default (40% of the window). Either way the chat keeps 480 px.
function setWorkWidth(w) {
  const want = w || Math.max(440, Math.min(680, window.innerWidth * 0.4));
  const room = $('#app').clientWidth - sideRoom() - 480;
  $('#workPanel').style.setProperty('--work-w', Math.round(Math.max(360, Math.min(room, want))) + 'px');
}

function openWork(kind) {
  work.open = kind;
  work.key = '';
  foldSideIfNoRoom();
  setWorkWidth(store.get('workW', 0));
  $('#app').classList.add('work-open');
  $('#workPanel').setAttribute('aria-hidden', 'false');
  $('#workPanel').inert = false;
  $('#workGrip').tabIndex = 0;
  $('#railCode').setAttribute('aria-pressed', String(kind === 'code'));
  $('#railBoard').setAttribute('aria-pressed', String(kind === 'board'));
  renderWork();
}

function closeWork() {
  work.open = null;
  work.key = '';
  $('#app').classList.remove('work-open');
  $('#workPanel').setAttribute('aria-hidden', 'true');
  $('#workPanel').inert = true;
  $('#workGrip').tabIndex = -1;
  $('#railCode').setAttribute('aria-pressed', 'false');
  $('#railBoard').setAttribute('aria-pressed', 'false');
}

function initWork() {
  $('#railCode').addEventListener('click', () => (work.open === 'code' ? closeWork() : openWork('code')));
  $('#railBoard').addEventListener('click', () => (work.open === 'board' ? closeWork() : openWork('board')));
  $('#workClose').addEventListener('click', closeWork);
  $('#workGo').addEventListener('click', () => {  // show the source in the chat, glowing for a moment
    if (!work.src) return;
    const target = work.open === 'code' ? work.src.box
      : (document.querySelector(`.msg[data-id="${work.src.shown.id}"] .pic-slot`) || document.querySelector(`.msg[data-id="${work.src.shown.id}"]`));
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    target.classList.remove('work-flash');
    void target.offsetWidth;
    target.classList.add('work-flash');
    setTimeout(() => target.classList.remove('work-flash'), 1700);
  });
  $('#workBody').addEventListener('click', (e) => {
    const copy = e.target.closest('.copy');
    if (copy) {
      copyText(codeTextOf(copy.closest('.code').querySelector('pre code'))).then(() => {
        copy.textContent = 'Copied';
        setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
      }, () => toast('Could not copy. Select the code instead.'));
    } else if (e.target.closest('.work-show') && work.src) {
      work.src.shown.picOpen = true;
      save();
      paint(work.src.shown);
      work.key = '';
      renderWork();
    } else if (e.target.closest('.work-lab') && work.src) {
      openLab(work.src.m);
    }
  });
  // Resize by the left edge: drag, or the arrow keys; double-click returns to the default width. Remembered.
  const shell = $('#app');
  const grip = $('#workGrip');
  const done = () => {
    store.set('workW', $('#workPanel').getBoundingClientRect().width);
    work.key = '';
    renderWork();  // the picture fits the new width
  };
  grip.addEventListener('pointerdown', (e) => {
    try { grip.setPointerCapture(e.pointerId); } catch { /* the drag still works without it */ }
    shell.classList.add('resizing');
  });
  grip.addEventListener('pointermove', (e) => {
    if (shell.classList.contains('resizing')) setWorkWidth(shell.getBoundingClientRect().right - e.clientX);
  });
  const stop = () => {
    if (!shell.classList.contains('resizing')) return;
    shell.classList.remove('resizing');
    done();
  };
  grip.addEventListener('pointerup', stop);
  grip.addEventListener('pointercancel', stop);
  grip.addEventListener('dblclick', () => {
    store.set('workW', 0);
    setWorkWidth(0);
    setTimeout(() => { work.key = ''; renderWork(); }, 380);
  });
  let fitTimer = 0;
  window.addEventListener('resize', () => {  // a smaller window: the panel gives way so the chat keeps its room
    if (!work.open) return;
    foldSideIfNoRoom();
    setWorkWidth(store.get('workW', 0));
    clearTimeout(fitTimer);
    fitTimer = setTimeout(() => { work.key = ''; renderWork(); }, 200);
  });
  let keyTimer = 0;
  grip.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: 24, ArrowRight: -24 }[e.key];
    if (!step) return;
    e.preventDefault();
    setWorkWidth($('#workPanel').getBoundingClientRect().width + step);
    clearTimeout(keyTimer);
    keyTimer = setTimeout(done, 400);
  });
}

function chatDay(saved) {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(saved || '');
  if (!m) return 'earlier';
  const d = new Date(+m[1], m[2] - 1, +m[3]);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((today - d) / 86400000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : 'earlier';
}

async function refreshSidebar() {
  try {
    const res = await api('/api/chats', {});
    recentChats = (await res.json()).chats || [];
  } catch (e) {
    if (e.message === 'locked') return;
    recentChats = null;
  }
  renderRecent();
}

function renderRecent() {
  const box = $('#recentChats');
  if (recentChats === null) { box.innerHTML = '<p class="side-empty">Could not load your chats.</p>'; return; }
  if (!recentChats.length) {
    box.innerHTML = `<p class="side-empty">${state.settings.saveOnLaptop ? 'No saved chats yet.' : 'Saving chats is off (Settings).'}</p>`;
    return;
  }
  box.innerHTML = '';
  for (const [key, label] of [['today', 'Today'], ['yesterday', 'Yesterday'], ['earlier', 'Earlier']]) {
    const chats = recentChats.filter((c) => chatDay(c.saved) === key);
    if (!chats.length) continue;
    const fold = document.createElement('div');
    fold.className = 'side-fold' + (openFolds.has(key) ? ' open' : '');
    fold.innerHTML = `<button type="button" class="side-item" aria-expanded="${openFolds.has(key)}"><svg class="i" aria-hidden="true">` +
      `<use href="#i-chev"/></svg><span class="side-label">${label}</span></button><div class="side-fold-body"${openFolds.has(key) ? '' : ' inert'}><div class="side-fold-inner">` +
      chats.map((c) => {
        const current = c.id === state.chatId;
        return `<div class="chat-row"><button type="button" class="side-item${current ? ' active' : ''}" data-chat="${esc(c.id)}" ` +
          `title="${esc(savedLabel(c.saved))} · ${c.count} messages"><span class="side-label">${esc(c.title)}</span></button>` +
          (current ? '' : `<button type="button" class="row-delete" data-delete="${esc(c.id)}" aria-label="Delete this chat" ` +
            'title="Delete this chat"><svg class="i" aria-hidden="true"><use href="#i-trash"/></svg></button>') + '</div>';
      }).join('') + '</div></div>';
    fold.firstChild.addEventListener('click', () => {
      const open = fold.classList.toggle('open');
      fold.firstChild.setAttribute('aria-expanded', String(open));
      fold.querySelector('.side-fold-body').inert = !open;
      if (open) openFolds.add(key); else openFolds.delete(key);
    });
    box.append(fold);
  }
}

async function loadChat(id) {
  if (state.busy) {  // the answer goes on: back to its chat, never stuck on Settings or Improve
    closeSidebarOnPhone();
    showView('chat');
    if (id !== state.chatId) toast('Wait until the current answer is finished.');
    return;
  }
  closeSidebarOnPhone();
  nav.hold = true;  // back and forward note the chat once it is open
  showView('chat');
  nav.hold = false;
  if (id === state.chatId) { navNote(); return; }
  await flushSync();  // keep the chat being left
  try {
    const res = await api('/api/load-chat', { id });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not open that chat.');
    state.messages = (data.messages || []).map((m) => Object.assign({ id: uid(), checks: [], text: '' }, m));
    clearNext();
    clearPrediction();
    state.chatId = id;
    store.set('chatId', id);
    const lastAsk = state.messages.filter((m) => m.role === 'user' && !m.kind).pop();  // an older chat has no pick: Automatic
    state.pick = store.get('picks', {})[id] || (lastAsk && lastAsk.pick && lastAsk.pick !== 'auto' ? lastAsk.pick : 'auto');
    store.set('pick', state.pick);
    state.boardNow = ''; store.set('boardNow', '');
    store.set('messages', slimMessages()); // not save(): just opening a chat should not move it to the top
    renderAll();
    renderRecent();
  } catch (e) {
    if (e.message !== 'locked') toast(e.message);
  }
  navNote();
}

async function deleteChat(c) {
  if (!await ask({ title: 'Delete this chat?', text: `"${c.title}" will be gone for good. This cannot be undone.`, yes: 'Delete', danger: true })) return;
  try {
    const res = await api('/api/delete-chat', { id: c.id });
    if (!res.ok) throw new Error((await res.json()).error || 'Could not delete that chat.');
    await refreshSidebar();
  } catch (e) {
    if (e.message !== 'locked') toast(e.message);
  }
}

// Search (Ctrl+K): chat titles and actions (owner's choice). Enter opens the first result.
const SEARCH_ACTIONS = [
  ['New chat', 'i-plus', () => $('#newBtn').click()],
  ['Improve Thiran', 'i-beat', () => openLessons()],
  ['Settings', 'i-settings', () => openSettings()],
  ['Lock this device', 'i-lock', () => lockDevice()],
];

function openSearch() {
  $('#searchBox').hidden = false;
  $('#searchInput').value = '';
  renderSearch('');
  $('#searchInput').focus();
  if (!recentChats.length) refreshSidebar().then(() => renderSearch($('#searchInput').value));
}
const closeSearch = () => { $('#searchBox').hidden = true; };

function renderSearch(query) {
  const q = query.trim().toLowerCase();
  const chats = (recentChats || []).filter((c) => !q || c.title.toLowerCase().includes(q)).slice(0, 8);
  const actions = SEARCH_ACTIONS.filter(([name]) => !q || name.toLowerCase().includes(q));
  const box = $('#searchResults');
  box.innerHTML = (chats.length ? '<div class="side-heading">Chats</div>' + chats.map((c) =>
    `<button type="button" class="side-item" data-chat="${esc(c.id)}"><svg class="i" aria-hidden="true"><use href="#i-chat"/></svg>` +
    `<span class="side-label">${esc(c.title)}</span></button>`).join('') : '') +
    (actions.length ? '<div class="side-heading">Actions</div>' + actions.map(([name, icon]) =>
      `<button type="button" class="side-item${name === 'Improve Thiran' ? ' improve' : ''}" data-action="${esc(name)}">` +
      `<svg class="i" aria-hidden="true"><use href="#${icon}"/></svg><span class="side-label">${name}</span></button>`).join('') : '') ||
    '<p class="side-empty">Nothing found.</p>';
  const first = box.querySelector('.side-item');
  if (first && q) first.classList.add('first');
}

function lockDevice() {
  store.set('code', '');
  state.code = '';
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  showLock('This device is locked. Enter the code to use it again.');
}

// ---------------------------------------------------------------- Thiran's lessons (self-improve)
// Rules Thiran wrote for itself after self-tests (tools/improve.py). Each was tested before it shows up here;
// the person at the laptop approves or denies it.

const PROBLEM_WORDS = [
  [/^asked about Settings/, 'Asked the learner about something the Settings already say'],
  [/^no Python program/, 'Gave no Python program for a Raspberry Pi question'],
  [/^no complete sketch/, 'Gave no complete sketch for a build request'],
  [/^Python grammar error/, 'Python code with a grammar error (often a broken blank)'],
  [/^circuit: circuit plan is not valid JSON/, 'Circuit plan was not valid JSON (the app could not read it)'],
  [/^circuit: /, 'Circuit plan: '],
  [/^compile error: /, 'Code did not compile: '],
  [/^mistake checker: /, 'Mistake checker: '],
  [/^behaviour test: /, 'Virtual Uno: '],  // practice only (tools/behaviour.py): the sketch run with its own parts
];

function problemWords(p) {
  for (const [re, words] of PROBLEM_WORDS) {
    if (re.test(p)) return words.endsWith(': ') ? words + p.replace(re, '').replace(/\bX\b/g, '…').replace(/\bN\b/g, '#') : words;
  }
  return p;
}

const LESSON_ACTIONS = {
  proposed: [['approved', 'Use this rule', 'approve'], ['denied', "Don't use it", 'deny']],
  approved: [['off', 'Stop using it', 'stop']],
  off: [['approved', 'Use it again', '']],
  denied: [['approved', 'Use it after all', '']],
};
const LESSON_STATUS = {
  proposed: 'Needs your decision', approved: 'Thiran uses this', off: 'Stopped by you', denied: 'Not used: you said no',
  rejected: 'Not used: the test showed it does not help enough', 'already fixed': 'Not needed: the mistake was already gone',
};

const RULE_TAGS = { approved: ['on', 'in use'], proposed: ['wait', 'waiting'], off: ['off', 'stopped'], denied: ['off', 'you said no'],
  rejected: ['off', 'not proven'], 'already fixed': ['off', 'not needed'] };

// The test numbers in one line: without and with the rule, how sure, the standard questions, Thiran's own guess.
function ruleEvidence(x) {
  const e = x.evidence || {};
  const c = storyCounts(e);
  if (x.chance == null) return x.status === 'already fixed' ? `Asked again, Thiran got all ${e.tries || 0} answers right: no rule needed.` : '';
  const pct = (n) => (c.tries ? Math.round(100 * n / c.tries) : 0);
  let t = `Without the rule ${c.without}/${c.tries} right (${pct(c.without)}%) · with it ${c.with}/${c.tries} (${pct(c.with)}%) · ${x.chance}% sure it helps`;
  if (e.standard) t += ` · standard questions ${e.standard_ok}/${e.standard}`;
  if (Number.isInteger(x.maker_guess)) t += ` · Thiran guessed ${x.maker_guess}%`;
  return t;
}

function ruleRows(x, canChange) {
  const [cls, word] = RULE_TAGS[x.status] || ['off', x.status];
  const row = document.createElement('tr');
  const actions = canChange ? LESSON_ACTIONS[x.status] || [] : [];
  row.innerHTML = `<td><button type="button" class="op-rule" aria-expanded="false">${esc(x.text || problemWords(x.problem))}</button></td>` +
    `<td><span class="op-tag ${cls}">${esc(word)}</span></td><td class="n">${x.chance == null ? '–' : x.chance + '%'}</td>` +
    `<td class="op-acts">${actions.map(([st, label]) => `<button type="button" class="btn-small" data-status="${st}">${esc(label)}</button>`).join('')}</td>`;
  const more = document.createElement('tr');
  more.className = 'op-more';
  more.hidden = true;
  const qs = (x.questions || []).map((q) => `<li>Tested on: ${esc(q)}</li>`).join('');
  more.innerHTML = `<td colspan="4"><p>${esc(x.why || problemWords(x.problem))}</p>` +
    (ruleEvidence(x) ? `<p class="op-mono">${esc(ruleEvidence(x))}</p>` : '') +
    `<ul>${qs}<li>Mistake found by the checks: ${esc(problemWords(x.problem))}</li><li>Rule ${esc(x.id)}, from ${esc(x.from_run || '?')} · ${esc(LESSON_STATUS[x.status] || x.status)}</li></ul></td>`;
  const toggle = row.querySelector('.op-rule');
  toggle.addEventListener('click', () => { more.hidden = !more.hidden; toggle.setAttribute('aria-expanded', String(!more.hidden)); });
  row.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => decideLesson(x, b.dataset.status)));
  return [row, more];
}

function renderLessons(data) {
  const list = $('#lessonsList');
  // Newest first, by date: this computer's rules are numbered, the ones that came with Thiran are named "maker-<n>".
  const all = (data.lessons || []).slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))
    || String(b.id).localeCompare(String(a.id), undefined, { numeric: true }));
  state.lessons = all;
  state.lessonsCanChange = data.can_change;
  const g = data.guesses || { right: 0, total: 0 };
  $('#lessonsGuesses').textContent = g.total ? `Thiran's own guesses before each test matched the test ${g.right} of ${g.total} times.` : '';
  const by = (...st) => all.filter((x) => st.includes(x.status));
  const inUse = by('approved'), waiting = by('proposed'), notUsed = by('off', 'denied', 'rejected', 'already fixed');
  $('#sumRules').textContent = `${inUse.length} in use (at most ${data.max_approved}) · ${waiting.length} waiting · ${notUsed.length} not used`;
  if (!all.length) {
    list.innerHTML = '<p class="history-empty">No rules yet. Practise now, then Test new rules now.</p>';
  } else {
    list.innerHTML = (data.can_change ? '' : '<p class="history-empty">Read only: decide on the computer Thiran runs on.</p>') +
      '<table class="op-table"><thead><tr><th>Rule</th><th>Status</th><th class="n">Sure</th><th></th></tr></thead><tbody></tbody></table>';
    const body = list.querySelector('tbody');
    [...waiting, ...inUse, ...notUsed].forEach((x) => body.append(...ruleRows(x, data.can_change)));
  }
  renderNeeds();
  if (!$('#panelShare').hidden) renderSend();  // the rules in the report text follow any change
  showLessonsBadge(all);
}

// Only what waits for a decision, each with its buttons; nothing else (owner, 2026-10-16: no unwanted screens).
function renderNeeds() {
  const box = $('#opNeeds');
  const rows = [];
  const engine = state.status && state.status.engine;
  if (engine && engine.state === 'error') {
    rows.push(`<div class="op-need"><span class="op-tag bad">brain</span><span class="t"><b>Thiran's brain stopped</b><small>${esc(engine.error || '')}</small></span></div>`);
  }
  const waiting = (state.lessons || []).filter((x) => x.status === 'proposed');
  waiting.forEach((x) => rows.push(`<div class="op-need" data-id="${esc(x.id)}"><span class="op-tag wait">rule</span>` +
    `<span class="t"><b>“${esc(x.text || '')}”</b><small>${esc(ruleEvidence(x))}</small></span>` +
    (state.lessonsCanChange ? '<button type="button" class="btn-small" data-status="approved">Use it</button>' +
      '<button type="button" class="btn-small deny" data-status="denied">No</button>' : '') + '</div>'));
  box.innerHTML = rows.join('') || '<div class="op-need quiet">Nothing needs you.</div>';
  box.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => {
    const x = waiting.find((w) => w.id === b.closest('[data-id]').dataset.id);
    if (x) decideLesson(x, b.dataset.status);
  }));
}

function showLessonsBadge(all) {
  const waiting = all.filter((x) => x.status === 'proposed').length;
  state.waitingRules = waiting;
  if (state.status) updateBanner();
  $('#improveBadge').hidden = !waiting;
  $('#improveBadge').textContent = waiting ? String(waiting) : '';
  $('#improveBtn').title = waiting ? `Improve Thiran: ${waiting} new rule${waiting > 1 ? 's wait' : ' waits'} for your decision`
    : 'Improve Thiran: the night shift, and rules Thiran wrote for itself';
}

async function refreshLessons(change) {
  try {
    const res = await api('/api/lessons', change || {});
    const data = await res.json();
    if (!res.ok) {
      toast(data.error || 'Could not change that rule.');
      if (change) await refreshLessons();
      return false;
    }
    renderLessons(data);
    return true;
  } catch (e) {
    if (e.message !== 'locked') $('#lessonsList').innerHTML = '<p class="history-empty">Could not load the lessons. Is Thiran AI still running?</p>';
    return false;
  }
}

// tab: a detail to open ('rules', 'night', 'data', 'share' or an add-on's); without one, the one open last time.
async function openLessons(tab) {
  if (!improveOn()) { showView('chat'); return; }
  const fresh = state.view !== 'improve';
  showView('improve');
  if (fresh) $('#lessonsList').innerHTML = '<p class="history-empty">Loading…</p>';
  showImproveTab(typeof tab === 'string' ? tab : store.get('improveTab', ''));
  pollLive();
  pollStats();
  await refreshLessons();
  await renderNight();
  renderSend();  // the one-line summary on Send a report
}

// ---------------------------------------------------------------- "Your learning" calendar (new-chat page)
// One square per day of the last year, brighter on days the learner asked Thiran more questions. Counts only, kept on
// the laptop (data/activity.json). Squares wave in, a bubble glides between squares, the total rolls digit by digit,
// and pointing at a shade in the legend highlights those days.

const DAY_MS = 86400000;
const LEARN_RANGE = 364;
const LEARN_NOTE = 'Brighter squares: days you asked Thiran more.';
const LEARN_DATE = new Intl.DateTimeFormat([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const learning = { days: new Map(), today: 0, levels: [], pinned: null };

// Shown on a new chat once the learner has asked anything at all, so a fresh install does not show an empty grid.
async function renderLearning() {
  const box = $('#learning');
  try {
    const data = await (await api('/api/learning', {})).json();
    learning.days = new Map((data.days || []).map((d) => [d.date, d.n]));
    learning.today = Date.parse(data.today + 'T00:00:00Z');
  } catch (e) { box.hidden = true; return; }
  if (![...learning.days.values()].some(Boolean)) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = '<p class="lesson-label">Your learning</p>' +
    '<p class="pr-sum"><span class="roll" aria-hidden="true"></span> <strong>questions asked</strong> ' +
    '<span class="pr-period">in the last year</span><span class="offscreen pr-say" role="status"></span></p>' +
    '<div class="pr-scroll"><div class="pr-canvas"><div class="pr-months" aria-hidden="true"></div>' +
    '<div class="pr-grid" role="grid" aria-label="Questions you asked Thiran per day"></div></div></div>' +
    `<div class="pr-legend"><span class="pr-caption" aria-live="polite">${LEARN_NOTE}</span>` +
    '<span class="pr-scale">Less <span class="pr-swatches" role="group" aria-label="Highlight days by shade"></span> More</span></div>' +
    '<div class="pr-tip"><div class="pr-bubble"><strong></strong><span></span></div></div>';
  const grid = box.querySelector('.pr-grid');
  const tip = box.querySelector('.pr-tip');
  grid.addEventListener('pointerover', (e) => { const c = e.target.closest('[data-i]'); if (c) learningTip(c); });
  grid.addEventListener('pointerleave', () => tip.classList.remove('open'));
  grid.addEventListener('focusin', (e) => { const c = e.target.closest('[data-i]'); if (c) learningTip(c); });
  grid.addEventListener('focusout', () => tip.classList.remove('open'));
  grid.addEventListener('keydown', (e) => {  // arrow keys move by day (up and down) and by week (left and right)
    const c = e.target.closest('[data-i]');
    const moves = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 };
    if (!c || !(e.key in moves)) return;
    e.preventDefault();
    const next = grid.querySelector(`[data-i="${Math.min(LEARN_RANGE - 1, Math.max(0, Number(c.dataset.i) + moves[e.key]))}"]`);
    c.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  });
  drawLearning();
}

function learningDay(i) {
  const time = learning.today - (LEARN_RANGE - 1 - i) * DAY_MS;
  return { time, n: learning.days.get(new Date(time).toISOString().slice(0, 10)) || 0 };
}

function drawLearning() {
  const box = $('#learning');
  const grid = box.querySelector('.pr-grid');
  const days = Array.from({ length: LEARN_RANGE }, (_, i) => learningDay(i));
  const max = Math.max(1, ...days.map((d) => d.n));
  const bounds = [Math.ceil(max * 0.25), Math.ceil(max * 0.5), Math.ceil(max * 0.75)];
  learning.levels = days.map(({ n }) => (n <= 0 ? 0 : n <= bounds[0] ? 1 : n <= bounds[1] ? 2 : n <= bounds[2] ? 3 : 4));
  const lead = new Date(days[0].time).getUTCDay();
  const weeks = Math.ceil((lead + LEARN_RANGE) / 7);
  const step = Math.min(12, 420 / (weeks + 6));  // the wave crosses the whole grid in under half a second
  grid.innerHTML = '';
  for (let k = 0; k < weeks * 7; k++) {
    const i = k - lead;
    const cell = document.createElement('span');
    cell.className = 'pr-cell' + (i < 0 || i >= LEARN_RANGE ? ' empty' : '');
    cell.style.setProperty('--wave', Math.round((Math.floor(k / 7) + (k % 7)) * step) + 'ms');
    if (i >= 0 && i < LEARN_RANGE) {
      const d = days[i];
      cell.dataset.i = i;
      cell.dataset.level = learning.levels[i];
      cell.setAttribute('role', 'gridcell');
      cell.tabIndex = i === LEARN_RANGE - 1 ? 0 : -1;
      cell.setAttribute('aria-label', `${learningWords(d.n)}, ${LEARN_DATE.format(new Date(d.time))}`);
    }
    grid.append(cell);
  }
  const months = new Intl.DateTimeFormat([], { month: 'short', timeZone: 'UTC' });
  box.querySelector('.pr-months').innerHTML = days.map((d, i) => [d, i]).filter(([d]) => new Date(d.time).getUTCDate() === 1)
    .map(([d, i]) => `<span style="--col:${Math.floor((lead + i) / 7)}">${months.format(new Date(d.time))}</span>`).join('');
  requestAnimationFrame(() => requestAnimationFrame(() => grid.classList.add('shown')));
  const scroller = box.querySelector('.pr-scroll');
  scroller.scrollLeft = scroller.scrollWidth;  // the newest days first on narrow screens
  const total = days.reduce((a, d) => a + d.n, 0);
  rollNumber(box.querySelector('.roll'), total);
  box.querySelector('.pr-say').textContent = `${total} questions asked in the last year`;
  const swatches = box.querySelector('.pr-swatches');
  swatches.innerHTML = [0, 1, 2, 3, 4].map((l) => `<button type="button" data-l="${l}" style="--shade:var(--color-calendar-${l})" ` +
    `aria-pressed="${learning.pinned === l}" aria-label="Highlight the days with shade ${l + 1} of 5"></button>`).join('');
  swatches.querySelectorAll('button').forEach((btn) => {
    const l = Number(btn.dataset.l);
    btn.addEventListener('pointerenter', () => learningHighlight(l));
    btn.addEventListener('focus', () => learningHighlight(l));
    btn.addEventListener('pointerleave', () => learningHighlight(learning.pinned));
    btn.addEventListener('blur', () => learningHighlight(learning.pinned));
    btn.addEventListener('click', () => {
      learning.pinned = learning.pinned === l ? null : l;
      swatches.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.l) === learning.pinned)));
      learningHighlight(learning.pinned);
    });
  });
}

const learningWords = (n) => (n ? `${n} question${n === 1 ? '' : 's'} asked` : 'No questions');

function learningHighlight(level) {
  const box = $('#learning');
  const grid = box.querySelector('.pr-grid');
  const caption = box.querySelector('.pr-caption');
  if (level === null) {
    delete grid.dataset.hl;
    caption.textContent = LEARN_NOTE;
    return;
  }
  grid.dataset.hl = level;
  const n = learning.levels.filter((x) => x === level).length;
  caption.textContent = `${n} day${n === 1 ? '' : 's'} with this shade`;
}

function learningTip(cell) {
  const box = $('#learning');
  const d = learningDay(Number(cell.dataset.i));
  const tip = box.querySelector('.pr-tip');
  tip.querySelector('strong').textContent = learningWords(d.n);
  tip.querySelector('.pr-bubble span').textContent = LEARN_DATE.format(new Date(d.time));
  const area = box.getBoundingClientRect();
  const c = cell.getBoundingClientRect();
  const half = tip.firstChild.getBoundingClientRect().width / 2 + 4;  // keep the whole bubble inside the card
  const x = Math.min(Math.max(c.left - area.left + c.width / 2, half), area.width - half);
  tip.style.transform = `translate(${x}px, ${c.top - area.top}px)`;
  tip.classList.add('open');
}

// ---------------------------------------------------------------- "Thiran is thinking"
// Owner's design: Leonardo's circle and square (static/vitruvian/frame.svg) turn separately, each with a dot running
// round it; in the centre one item at a time blinks in, quickly replacing the last: அ, a component symbol
// (static/symbols, public domain), a number, a letter, the Thiran chip, and round again. Every 0.15 s, or 0.25 s while
// "Think harder" is on. It always moves, even when the computer asks for less motion (owner's decision).

const THINK_SYMBOLS = ['resistor', 'capacitor', 'diode', 'led', 'transistor-npn', 'cell-battery', 'ground'];
const THINK_ORDER = ['tamil', 'symbol', 'number', 'letter', 'chip'];
const THINK_CX = 14114;
const THINK_CY = 13174;
const anyOf = (list) => list[Math.floor(Math.random() * list.length)];
let thinkTimer = 0;
let thinkStep = 0;

function thinkItem(kind) {
  if (kind === 'symbol') {
    return `<use href="/symbols/symbols.svg#sym-${anyOf(THINK_SYMBOLS)}" x="${THINK_CX - 9000}" y="${THINK_CY - 6400}" width="18000" height="12800"/>`;
  }
  if (kind === 'chip') {  // the logo's chip, filling the middle
    return `<g transform="translate(${THINK_CX - 16 * 620} ${THINK_CY - 16 * 620}) scale(620)" fill="none" stroke="currentColor" ` +
      'stroke-width="2.2" stroke-linecap="round"><rect x="9.5" y="9.5" width="13" height="13" rx="2.5"/>' +
      '<circle cx="16" cy="16" r="2.4" fill="currentColor" stroke="none"/>' +
      '<path d="M13 5.5v4M19 5.5v4M13 22.5v4M19 22.5v4M5.5 13h4M5.5 19h4M22.5 13h4M22.5 19h4"/></g>';
  }
  const text = kind === 'tamil' ? 'அ' : kind === 'number' ? anyOf('0123456789') : anyOf('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  return `<text x="${THINK_CX}" y="${THINK_CY}"${kind === 'tamil' ? ' class="tamil"' : ''}>${text}</text>`;
}

function thinkerSvg() {
  return '<svg class="thinker" viewBox="0 0 28240 28240" aria-hidden="true">' +
    `<g class="turn-circle"><use class="frame-line" href="/vitruvian/frame.svg#vm-circle"/>` +
    `<circle class="bead" cx="${THINK_CX}" cy="822" r="430"/></g>` +
    '<g class="turn-square"><use class="frame-line" href="/vitruvian/frame.svg#vm-square"/>' +
    '<circle class="bead" r="430"><animateMotion dur="4s" repeatCount="indefinite" path="M3901 5065H24261V25507H3901Z"/></circle>' +
    `</g><g class="glyph">${thinkItem('tamil')}</g></svg>`;
}

function startThinking() {
  if (thinkTimer) return;
  const tick = () => {
    const glyphs = document.querySelectorAll('.thinker .glyph');
    if (!glyphs.length) { thinkTimer = 0; return; }  // the answer has started: stop
    thinkStep++;
    const html = thinkItem(THINK_ORDER[thinkStep % THINK_ORDER.length]);
    glyphs.forEach((g) => { g.innerHTML = html; });
    thinkTimer = setTimeout(tick, state.settings.think ? 250 : 150);
  };
  thinkTimer = setTimeout(tick, 150);
}

// A number whose digits roll to their new value, each digit a column of 0-9.
function rollNumber(el, value) {
  const text = new Intl.NumberFormat().format(value);
  if (el.dataset.len !== String(text.length)) {
    el.dataset.len = text.length;
    el.innerHTML = [...text].map((ch) => (/\d/.test(ch)
      ? '<i><span>' + [...'0123456789'].map((d) => `<b>${d}</b>`).join('') + '</span></i>'
      : `<i><span><b>${esc(ch)}</b></span></i>`)).join('');
  }
  [...text].forEach((ch, k) => {
    if (/\d/.test(ch)) el.children[k].firstChild.style.transform = `translateY(-${Number(ch) * 1.2}em)`;
  });
}

// ---------------------------------------------------------------- night shift (tools/nightshift.py)

const AFTER_WORDS = { none: 'Do nothing', hibernate: 'Hibernate the laptop', shutdown: 'Shut down the laptop' };

function clock(ts) { return new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }

function timetable(plan, step, after) {
  if (!plan || !plan.length) return '';
  return '<ol class="night-plan">' + plan.map(([what, a, b], i) =>
    `<li class="${i === step ? 'now' : ''}">${clock(a)} – ${clock(b)}: ${what === 'practice' ? 'practice questions' : 'test new rules'}</li>`).join('') +
    `<li>${clock(plan[plan.length - 1][2])}: ${AFTER_WORDS[after].toLowerCase()}</li></ol>`;
}

async function nightCall(body) {
  const res = await api('/api/nightshift', body);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'The night shift could not be changed.');
  return data;
}

// ---------------------------------------------------------------- night shift report
// After every night shift, even when no rule passed (owner's design, design/previews/step10-night-report.html):
// each round's score, the mistakes by kind, and every mistake the rule step looked at as a short story:
// what Thiran got wrong, what happened next, and (when no rule fixed it) how it is handled now.

const NIGHT_KINDS = [[/^Python grammar error/, 'Python code with a grammar error'], [/^no Python program/, 'No Python program'],
  [/^circuit/, 'Circuit plan'], [/^compile error/, 'Code did not compile'], [/^mistake checker/, 'Mistake checker'],
  [/^asked about Settings/, 'Asked about Settings'], [/^behaviour test/, 'Behaviour test (virtual Uno)'],
  [/^request failed/, 'Thiran did not answer']];
const STORY_TITLES = [[/^Python grammar error/, 'Python code with a grammar error'],
  [/^no Python program/, 'No Python program in a Raspberry Pi answer'],
  [/^circuit: connection uses unknown part/, 'Circuit plan uses a part that is not in its parts list'],
  [/^circuit: power pin/, 'Circuit plan powers a part from the wrong pin'], [/^circuit/, 'A problem in the circuit plan'],
  [/^compile error: X was not declared/, 'Code did not compile: a name was never declared'], [/^compile error/, 'Code did not compile'],
  [/^mistake checker: Pin N is switched HIGH/, 'A pin is switched on but never off'],
  [/^mistake checker: Pin N is used for a/, 'A part is wired to pin 0 or 1, which the USB connection needs'],
  [/^mistake checker/, 'The mistake checker found a problem'], [/^asked about Settings/, 'Asked about something the Settings already say'],
  [/^behaviour test/, 'The sketch did not work on the virtual Uno']];
const STORY_SAID = [[/^Python grammar error/, "The Python program could not run: one line broke Python's grammar."],
  [/^no Python program/, 'The answer explained the idea but gave no Python program to run on the Pi.'],
  [/^circuit: connection uses unknown part/, 'The circuit plan connects a part that it never listed, so the Lab cannot build it.'],
  [/^compile error: X was not declared/, 'The sketch used a name it never created, so it would not compile.']];
const CAUGHT_BY = [[/^Python grammar/, 'the Python grammar check'], [/^compile error/, 'the compiler'],
  [/^mistake checker/, 'the mistake checker'], [/^circuit/, 'the circuit-plan check']];
const pickWords = (list, text, fallback) => (list.find(([re]) => re.test(text || '')) || [null, fallback])[1];
const times = (n) => (n === 1 ? 'one time' : n === 2 ? 'two times' : `${n} times`);

// The tries without and with the rule, including any re-test, as on the rule cards.
function storyCounts(e) {
  const more = e.retest || {};
  return { tries: (e.tries || 0) + (more.tries || 0), without: (e.without || 0) + (more.without || 0), with: (e.with || 0) + (more.with || 0) };
}

function handledNow(s) {
  const c = storyCounts(s.evidence || {});
  const wrong = c.tries - c.without;
  let text = wrong > 0 ? `Not fixed: without a rule it went wrong ${wrong} time${wrong > 1 ? 's' : ''} in ${c.tries}.`
    : 'Not fixed, but it did not happen again in the test.';
  const catcher = pickWords(CAUGHT_BY, s.problem, null);
  if (catcher) {
    text += state.settings.autoCheck
      ? ` When it happens in a chat, ${catcher} catches it and Thiran is asked to correct it, up to ${times(MAX_FIX_ROUNDS)}, before you get the answer.`
      : ` Switch on "Check my code automatically" in Settings, so ${catcher} catches it in a chat and Thiran corrects it.`;
  }
  return text + ' If it keeps coming back, a later night shift tests a new rule.';
}

function nightStory(s) {
  const check = s.check || '';
  const snippet = wrongLine(check);
  let wrong = `<p>${esc(s.why || pickWords(STORY_SAID, s.problem, problemWords(s.problem)))}</p>`;
  if (snippet) wrong += `<pre class="story-code">${esc(snippet.slice(0, 160))}</pre>`;
  else if (/^mistake checker/.test(check)) wrong += `<p class="lesson-small">Checker: ${esc(check.split('|')[0].replace('mistake checker: ', '').slice(0, 170))}</p>`;

  const c = storyCounts(s.evidence || {});
  const tested = s.chance == null ? `Thiran wrote a rule: “${esc(s.text || '')}”`
    : `Thiran wrote a rule: “${esc(s.text || '')}” Tested on the same question ${c.tries} times each way: ${c.without} right ` +
      `without the rule, ${c.with} with it. The test was ${s.chance}% sure it helps`;
  const guess = Number.isInteger(s.maker_guess) ? ` Thiran had guessed ${s.maker_guess}%.` : '';
  const steps = [['wrong', 'What Thiran got wrong', wrong]];
  let pill = 'Still happens sometimes';
  let cls = 'open';
  if (s.status === 'already fixed') {
    [pill, cls] = ['Fixed by itself', 'fixed'];
    steps.push(['fixed', 'What happened next', `<p>Asked the same question again ${c.tries} times: right every time. It was a rare slip, so no rule is needed.</p>`]);
  } else if (s.status === 'proposed') {
    [pill, cls] = ['Waits for you', 'waiting'];
    steps.push(['', 'What happened next', `<p>${tested}, enough to pass. It waits for your decision under Rules.${guess}</p>`]);
  } else if (s.status === 'approved') {
    [pill, cls] = ['Fixed with a rule', 'fixed'];
    steps.push(['fixed', 'What happened next', `<p>${tested}. You said yes, so Thiran uses it now.${guess}</p>`]);
  } else {
    const end = s.status === 'rejected' ? (s.chance == null ? '' : '; a rule needs 90%, so it is not used.')
      : s.status === 'denied' ? '. You said no to it.' : '. You stopped it.';
    steps.push(['', 'What happened next', `<p>${tested}${end}${guess}</p>`]);
    steps.push(['open', 'How it is handled now', `<p>${esc(handledNow(s))}</p>`]);
  }
  return `<article class="story"><div class="story-head"><strong>${esc(pickWords(STORY_TITLES, s.problem, problemWords(s.problem)))}</strong>` +
    `<span class="story-pill ${cls}">${pill}</span></div><p class="story-q">Question: “${esc(s.question || '')}”</p>` +
    steps.map(([c2, title, body]) => `<div class="story-step ${c2}"><span>${title}</span>${body}</div>`).join('') + '</article>';
}

// ---------------------------------------------------------------- the last practice, in numbers
// Owner, 2026-10-16 ("minimal graphics, more information"): no charts. Each round's numbers in a table, the mistakes by
// kind with what happened next, and every mistake's story folded (built only when opened, for speed).

function nightSummary(r) {
  if (!r || !r.rounds.length) return 'none yet';
  const R = r.rounds.filter((x) => x.total);
  const total = R.reduce((a, x) => a + x.total, 0), passed = R.reduce((a, x) => a + x.passed, 0);
  const mins = Math.round(((r.finished || Date.now() / 1000) - r.started) / 60);
  const day = new Date(r.started * 1000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${day} · ${Math.floor(mins / 60)} h ${mins % 60} min · ${total} answers · ${total ? Math.round(100 * passed / total) : 0}% right · ${total - passed} mistakes`;
}

function renderNightReport(st) {
  const box = $('#nightReport');
  const r = st && st.report;
  $('#sumNight').textContent = nightSummary(r);
  if (r && r.finished) store.set('nightSeen', r.finished);  // seen: the banner on the chat page can go
  updateBanner();
  if ($('#panelNight').hidden) return;  // built when it is opened
  if (!r || !r.rounds.length) {
    box.innerHTML = '<p class="history-empty">No practice report yet. Practise now or start a night shift.</p>';
    return;
  }
  const how = r.state === 'stopped' ? 'stopped by you' : r.finished ? 'finished' : 'running';
  const rows = r.rounds.map((x, i) => `<tr><td>${i + 1} · ${clock(x.time)}</td><td class="n">${x.total}</td>` +
    `<td class="n">${x.total ? (100 * x.passed / x.total).toFixed(1) : '0.0'}%</td><td class="n">${x.total - x.passed}</td>` +
    `<td class="n">${x.total && x.seconds ? (x.seconds / x.total).toFixed(1) + ' s' : '–'}</td></tr>`).join('');
  const kinds = {};
  r.rounds.forEach((x) => x.problems.forEach((p) => { const k = pickWords(NIGHT_KINDS, p, 'Other'); kinds[k] = (kinds[k] || 0) + 1; }));
  const count = (list) => r.stories.filter((s) => list.includes(s.status)).length;
  const next = [[count(['proposed']), 'wait for you'], [count(['already fixed']), 'fixed by itself'],
    [count(['approved']), 'fixed with a rule in use'], [count(['rejected']), 'still happen: no rule proven, the checkers catch them'],
    [count(['denied', 'off']), 'rules you said no to or stopped']].filter(([n]) => n);
  box.innerHTML = `<p class="op-mono">${esc(textDay(r.started))}, ${clock(r.started)} – ${clock(r.finished || Date.now() / 1000)} · ${how}</p>` +
    '<table class="op-table"><thead><tr><th>Round</th><th class="n">Answers</th><th class="n">Right</th><th class="n">Mistakes</th>' +
    `<th class="n">Avg time</th></tr></thead><tbody>${rows}</tbody></table>` +
    (Object.keys(kinds).length ? '<p class="lesson-label">Mistakes by kind</p><ul class="op-kinds">' +
      Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<li><span>${esc(k)}</span><b>${n}</b></li>`).join('') + '</ul>' : '') +
    (next.length ? `<p class="lesson-small">What happened next: ${next.map(([n, w]) => `${n} ${w}`).join(' · ')}.</p>` : '') +
    (r.stories.length ? `<details class="op-stories"><summary>Every mistake Thiran looked at, one by one (${r.stories.length})</summary><div class="stories"></div></details>` : '') +
    '<div class="op-foot"><button type="button" class="btn-small" id="sendThis">Send this report</button></div>';
  const details = box.querySelector('.op-stories');
  if (details) {
    details.addEventListener('toggle', () => {
      const list = details.querySelector('.stories');
      if (!details.open || list.childElementCount) return;
      list.innerHTML = r.rounds.map((round, i) => {
        const mine = r.stories.filter((s) => s.run === round.run);
        return mine.length ? `<h4 class="story-round">Round ${i + 1} · ${clock(round.time)}</h4>` + mine.map(nightStory).join('') : '';
      }).join('');
    });
  }
  $('#sendThis').addEventListener('click', () => { state.sendPick = new Set([r.id]); showImproveTab('share'); });
}

// The exact wrong line, when the check quoted one (a compiler message's last line, or the line after a Python error).
function wrongLine(check) {
  if (/^compile error/.test(check || '')) {
    const lines = check.split('\n').filter((l) => l.trim() && !/In function/.test(l));
    return (lines[lines.length - 1] || '').trim();
  }
  return (check || '').includes('\n') ? check.split('\n').slice(1).join('\n').trim() : '';
}

// ---------------------------------------------------------------- send report
// The person sends it themselves (owner, 2026-10-03: "they should know what they are doing"): the Share tab shows
// what goes in and what never does, the exact text word for word, and how sending works. Thiran AI copies the text
// and opens the project's GitHub "new issue" page (config report_issues_url; empty until the first release).
// The text holds night shift reports and Thiran's rules only: never chats, Settings, "About me", the access code or
// file names.

const GITHUB_LIMIT = 65000;  // characters in one GitHub issue
const textDay = (ts) => new Date(ts * 1000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const textTime = (ts) => new Date(ts * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const RULE_STATE = { approved: 'in use', proposed: 'waits for a decision', rejected: 'not used: the test could not show it helps',
  denied: 'not used: the owner said no', off: 'stopped by the owner' };

function reportText(reports, rules, model) {
  const out = ['# Thiran AI report', '', `Made on ${textDay(Date.now() / 1000)} by Thiran AI. Model file: ${model || 'unknown'}.`,
    'It holds only what Thiran practised and learned on this computer: no chats, no settings, no personal details.'];
  for (const r of reports) {
    const end = r.finished || Date.now() / 1000;
    const mins = Math.round((end - r.started) / 60);
    const kinds = {};
    r.rounds.forEach((x) => x.problems.forEach((p) => { const k = pickWords(NIGHT_KINDS, p, 'Other'); kinds[k] = (kinds[k] || 0) + 1; }));
    out.push('', `## Night shift: ${textDay(r.started)}, ${textTime(r.started)}–${textTime(end)} (${Math.floor(mins / 60)} h ${mins % 60} min, ` +
      `${r.state === 'stopped' ? 'stopped early' : 'finished'})`, '',
      'Practice: ' + r.rounds.map((x, i) => `round ${i + 1}: ${x.passed} of ${x.total} right`).join(' · '),
      `Mistakes found (${Object.values(kinds).reduce((a, b) => a + b, 0)}): ` +
      Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' · '));
    for (const s of r.stories) {
      const c = storyCounts(s.evidence || {});
      const line = wrongLine(s.check);
      const how = { 'already fixed': 'fixed by itself', proposed: 'waits for a decision', approved: 'fixed with a rule' }[s.status] || 'still happens sometimes';
      out.push('', `### ${pickWords(STORY_TITLES, s.problem, problemWords(s.problem))} (${how})`, `- Question: ${s.question}`,
        `- What Thiran got wrong: ${s.why || pickWords(STORY_SAID, s.problem, problemWords(s.problem))}` +
        (line ? '\n  `' + line.replace(/`/g, "'").replace(/\n/g, ' ').slice(0, 160) + '`' : ''));
      if (s.status === 'already fixed') {
        out.push(`- What happened next: asked the same question again ${c.tries} times, right every time. No rule needed.`);
      } else {
        const wrong = c.tries - c.without;
        out.push(`- What happened next: Thiran wrote a rule: "${s.text}". Tested ${c.tries} times each way: ${c.without} right without it, ` +
          `${c.with} with it; ${s.chance}% sure it helps (a rule needs 90%).` +
          (Number.isInteger(s.maker_guess) ? ` Thiran had guessed ${s.maker_guess}%.` : '') +
          (['rejected', 'denied', 'off'].includes(s.status) ? `\n- Now: without a rule it went wrong ${wrong} time${wrong === 1 ? '' : 's'} in ${c.tries}.` : ''));
      }
    }
  }
  out.push('', `## Thiran's rules (${rules.length} written so far)`, '');
  for (const x of rules) {
    const c = storyCounts(x.evidence || {});
    out.push(`- Rule ${x.id}, ${RULE_STATE[x.status] || x.status}: "${x.text}"` +
      (x.chance == null ? '' : ` Without it ${c.without} of ${c.tries} right, with it ${c.with} of ${c.tries}; ${x.chance}% sure it helps.`));
  }
  return out.join('\n');
}

// The ticked reports and the rules, as shown in the box: this is exactly what Copy and Save use.
function sendTextNow() {
  const reports = (state.sendReports || []).filter((r) => state.sendPick && state.sendPick.has(r.id));
  const rules = (state.lessons || []).filter((x) => x.text);
  return { text: reportText(reports, rules, state.sendModel), reports, rules };
}

function paintSend() {
  const { text, reports, rules } = sendTextNow();
  const empty = !reports.length && !rules.length;
  $('#sendText').textContent = empty ? 'Nothing to send yet: tick a report, or wait until Thiran has written rules.' : text;
  $('#sendCount').textContent = empty ? '' : `(${text.length.toLocaleString()} characters; one GitHub issue holds up to ${GITHUB_LIMIT.toLocaleString()})`;
  const tooLong = text.length > GITHUB_LIMIT;
  $('#sendGithub').disabled = empty || tooLong;
  $('#sendSave').disabled = empty;
  $('#sendNote').textContent = tooLong ? 'Too long for one GitHub issue: untick a report, or use "Save as a file".'
    : state.sendUrl ? '' : 'Thiran AI is not on GitHub yet. Until the first release, "Copy and open GitHub" only copies the text and says so.';
}

async function renderSend() {
  let st;
  try { st = await nightCall({ reports: true }); } catch (e) { st = { reports: [] }; }
  state.sendReports = st.reports || [];
  state.sendModel = st.model_file || '';
  state.sendUrl = st.issues_url || '';
  // First time: tick the reports not copied for sending before. "Send this report" ticks just that one.
  if (!state.sendPick) state.sendPick = new Set(state.sendReports.filter((r) => !r.copied).map((r) => r.id));
  $('#sendReports').innerHTML = state.sendReports.length ? state.sendReports.map((r) => {
    const mistakes = r.rounds.reduce((a, x) => a + x.problems.length, 0);
    return `<label class="kept-row"><input type="checkbox" data-report="${esc(r.id)}"${state.sendPick.has(r.id) ? ' checked' : ''}>` +
      `<b>${esc(textDay(r.started))} · ${textTime(r.started)}–${textTime(r.finished || r.started)} · ${r.rounds.length} round${r.rounds.length === 1 ? '' : 's'} · ` +
      `${mistakes} mistake${mistakes === 1 ? '' : 's'}</b><span>${r.copied ? 'copied for sending on ' + esc(textDay(r.copied)) : 'not sent yet'}</span></label>`;
  }).join('') : '<p class="history-empty">No night shift reports yet. They appear here after a night shift.</p>';
  const fresh = state.sendReports.filter((r) => !r.copied).length;
  $('#sumShare').textContent = `${state.sendReports.length} report${state.sendReports.length === 1 ? '' : 's'} · ${fresh} not sent yet`;
  paintSend();
}

async function sendToGithub() {
  const { text, reports } = sendTextNow();
  let copied = true;
  try { await navigator.clipboard.writeText(text); } catch (e) { copied = false; }
  if (!copied) {  // let the person copy it: select the whole text
    const range = document.createRange();
    range.selectNodeContents($('#sendText'));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    toast('Copying was blocked. The text is selected: press Ctrl+C to copy it.');
    return;
  }
  if (reports.length) {
    try { await nightCall({ copied: reports.map((r) => r.id) }); } catch (e) { /* only the "not sent yet" mark */ }
  }
  if (state.sendUrl) {
    const title = `Night shift report, ${textDay(Date.now() / 1000)}`;
    const body = 'Paste the Thiran AI report here (Thiran AI copied it for you). Read it once more before you press Submit.';
    window.open(`${state.sendUrl}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`, '_blank', 'noopener');
    toast('Copied. GitHub is open: paste the text, read it, and press Submit. Nothing is sent before that.');
  } else {
    toast('Copied. Thiran AI is not on GitHub yet, so no page was opened. Nothing was sent.');
  }
  await renderSend();
}

function saveReportFile() {
  const { text } = sendTextNow();
  saveTextFile(`thiran-ai-report-${new Date().toISOString().slice(0, 10)}.md`, text, 'Nothing was sent.');
}

// Saves text as a file. In the Thiran AI window Windows asks where (the window does not do web downloads); in a web
// browser it goes to the downloads folder.
async function saveTextFile(name, text, note = '') {
  if (desk.api) {
    const path = await desk.api.save_file(name, text);
    if (path) toast(`Saved: ${path}. ${note}`);
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast(`Saved to your downloads. ${note}`);
}

// ---------------------------------------------------------------- live log and "run one step now"
// Everything the old .bat tools did runs inside the app (owner, 2026-10-03): the night shift, Practise now and Test
// new rules now. One at a time; Improve Thiran shows what it does, line by line (design/previews/step12-tools-live-log.html).
// "Show as printed" shows the tool's own lines unchanged.

const live = { offset: -1, lines: [], timer: 0, running: false, follow: true, raw: store.get('liveRaw', false), status: null, source: null };
const LIVE_MAX = 1500;  // lines kept on screen

async function tasksCall(body) {
  const res = await api('/api/tasks', body);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'That did not work.');
  return data;
}

// One log line made easy to scan: the same words, with marks and colours. Nothing is left out.
function logLineHtml(line) {
  const t = line.trim();
  if (!t) return '';
  if (t.startsWith('=====')) return `<div class="log-step">${esc(t.replace(/^=+\s*|\s*=+$/g, ''))}</div>`;
  if (t.startsWith('->')) return `<div class="log-problem">${esc(t.slice(2).trim())}</div>`;
  const q = /^(\d+)\s+r\d+\s+(PASS|FAIL)\s+(\S+)\s+(\d+s)\s+(.*)$/.exec(t);
  if (q) {
    const ok = q[2] === 'PASS';
    return `<div class="log-q ${ok ? 'ok' : 'bad'}"><span class="mark" aria-label="${ok ? 'right' : 'wrong'}">${ok ? '✓' : '✗'}</span>` +
      `<span class="n">${q[1]}</span><span class="kind">${esc(q[3])}</span><span class="q">${esc(q[5])}</span><span class="secs">${q[4]}</span></div>`;
  }
  if (t.startsWith('Mistake type')) return `<div class="log-type">${esc(t)}</div>`;
  if (/^(PROVEN|not proven)\b/.test(t)) return `<div class="log-result${t.startsWith('PROVEN') ? ' ok' : ''}">${esc(t)}</div>`;
  return `<div class="log-line">${esc(t)}</div>`;
}

function paintLiveBody(fresh) {
  const body = $('#liveBody');
  body.classList.toggle('raw', live.raw);
  const html = (lines) => (live.raw ? esc(lines.join('\n')) + '\n' : lines.map(logLineHtml).join(''));
  if (fresh) body.innerHTML = html(live.lines);
  else if (live.newLines.length) body.insertAdjacentHTML('beforeend', html(live.newLines));
  if (!live.raw) while (body.childElementCount > LIVE_MAX) body.firstElementChild.remove();
  if (live.follow) body.scrollTop = body.scrollHeight;
}

function paintLiveHead() {
  const st = live.status || {};
  const box = $('#liveLog');
  box.classList.toggle('running', !!st.running);
  const right = live.lines.filter((l) => /^\s*\d+\s+r\d+\s+PASS\b/.test(l)).length;
  const wrong = live.lines.filter((l) => /^\s*\d+\s+r\d+\s+FAIL\b/.test(l)).length;
  const step = [...live.lines].reverse().find((l) => l.trim().startsWith('=====') && !/Stopped by you/.test(l));
  const now = step ? step.replace(/^=+\s*|\s*=+$/g, '').replace(/^\d\d:\d\d\s+/, '') : '';
  $('#liveTitle').textContent = !st.label && !live.lines.length ? 'Nothing has run yet'
    : (st.label || 'Last run') + (st.running ? '' : st.ended ? ` · ended at ${clock(st.ended)}` : '');
  $('#liveSub').textContent = [right + wrong ? `${right + wrong} answered: ${right} right, ${wrong} wrong` : '',
    st.running && now && now !== st.label ? `now: ${now}` : ''].filter(Boolean).join(' · ') || (st.running ? 'Starting…' : '');
  $('#liveRaw').setAttribute('aria-pressed', String(live.raw));
}

function renderRunNow() {
  const can = !!state.lessonsCanChange;
  const st = live.status || {};
  const busy = !!st.running || !!(state.night && state.night.running);
  ['#practiceNow', '#rulesNow', '#practiceHours', '#nightBtn'].forEach((id) => { $(id).disabled = busy || !can; });
  $('#opStop').disabled = !busy || !can || st.name === 'rest';  // practice while resting stops by itself when you are back
}

async function pollLive() {
  clearTimeout(live.timer);
  if (state.view !== 'improve') return;  // only while Improve Thiran is open
  let st;
  try {
    st = await tasksCall({ log: live.offset, source: live.source });
  } catch (e) {
    live.timer = setTimeout(pollLive, 5000);
    return;
  }
  const fresh = st.reset || live.offset < 0;
  const lines = (st.text || '').split(/\r?\n/).filter((l, i, a) => l || i < a.length - 1);  // Windows ends lines with CR LF
  if (fresh) live.lines = [];
  live.newLines = lines;
  live.lines = live.lines.concat(lines).slice(-LIVE_MAX);
  live.offset = st.offset;
  const ended = live.running && !st.running;
  live.running = st.running;
  live.status = st;
  live.source = st.source || live.source;
  paintLiveBody(fresh);
  paintLiveHead();
  renderRunNow();
  if (ended) { await refreshLessons(); await renderNight(); }  // a run finished: fresh rules and report
  live.timer = setTimeout(pollLive, st.running ? 1000 : 8000);
}

async function startTask(start) {
  try {
    await tasksCall({ start });
    live.follow = true;
    toast('Started. Follow it in the live log.');
  } catch (e) {
    if (e.message !== 'locked') toast(e.message);
  }
  pollLive();
}

async function stopTask() {
  const label = (live.status && live.status.label) || 'it';
  if (!await ask({ title: `Stop ${label}?`, text: 'What was done so far is kept.', yes: 'Stop', no: 'Keep running', danger: true })) return;
  try { await tasksCall({ stop: true }); toast('Stopped.'); } catch (e) { if (e.message !== 'locked') toast(e.message); }
  await pollLive();
  await renderNight();
}

async function renderNight() {
  const box = $('#nightShift');
  const canChange = state.lessonsCanChange;
  let st;
  try { st = await nightCall({ report: true }); } catch (e) { box.hidden = true; return; }
  state.night = st;
  renderNightReport(st);
  renderRunNow();
  if (st.running) {
    box.hidden = false;
    box.innerHTML = `<p><strong>Night shift running</strong> until ${clock(st.plan[st.plan.length - 1][2])}. Stop ends it; finished work is kept.</p>` +
      timetable(st.plan, st.step, st.after);
    $('#nightBtn').setAttribute('aria-expanded', 'true');
    return;
  }
  box.hidden = !(canChange && state.nightFormOpen);
  $('#nightBtn').setAttribute('aria-expanded', String(!box.hidden));
  if (!canChange) return;
  const hours = store.get('nightHours', 7);
  const after = store.get('nightAfter', 'none');
  box.innerHTML = '<div class="op-night-row">' +
    `<label>For <select id="nightHours" aria-label="How many hours">${[2, 4, 6, 7, 8, 10, 12].map((h) => `<option value="${h}"${h === hours ? ' selected' : ''}>${h} h</option>`).join('')}</select></label>` +
    `<label>then <select id="nightAfter" aria-label="When it is done">${Object.entries(AFTER_WORDS).map(([k, v]) => `<option value="${k}"${k === after ? ' selected' : ''}>${v.toLowerCase()}</option>`).join('')}</select></label>` +
    '<button type="button" class="btn-small approve" id="nightStart">Start</button></div><div id="nightPlan"></div>' +
    '<p class="lesson-small">Practice questions and rule tests take turns. Keep the computer plugged in and Thiran AI open; it will not ' +
    'sleep meanwhile. Before it hibernates or shuts down you have 2 minutes to press Stop.</p>';
  const preview = async () => {
    const h = Number($('#nightHours').value);
    store.set('nightHours', h);
    store.set('nightAfter', $('#nightAfter').value);
    try { $('#nightPlan').innerHTML = timetable((await nightCall({ preview: h })).plan, -1, $('#nightAfter').value); } catch (e) { $('#nightPlan').innerHTML = ''; }
  };
  $('#nightHours').addEventListener('change', preview);
  $('#nightAfter').addEventListener('change', preview);
  $('#nightStart').addEventListener('click', startNight);
  if (!box.hidden) await preview();
}

async function startNight() {
  const hours = Number($('#nightHours').value);
  const after = $('#nightAfter').value;
  if (after !== 'none' && !await ask({ title: 'Start the night shift?', text: `For ${hours} hours, then ${AFTER_WORDS[after].toLowerCase()}.`, yes: 'Start' })) return;
  try {
    await nightCall({ start: { hours, after } });
    state.nightFormOpen = false;
    toast('Night shift started. Follow it in the live log.');
    live.follow = true;
    pollLive();
  } catch (e) {
    if (e.message !== 'locked') toast(e.message);
  }
  await renderNight();
}

async function stopNight() {
  if (!await ask({ title: 'Stop the night shift?', text: 'Everything done so far is kept.', yes: 'Stop', no: 'Keep running', danger: true })) return;
  try {
    await nightCall({ stop: true });
    toast('Night shift stopped.');
  } catch (e) {
    if (e.message !== 'locked') toast(e.message);
  }
  await renderNight();
}

async function decideLesson(x, status) {
  if (await refreshLessons({ id: x.id, status })) {
    toast({ approved: 'Approved: Thiran uses this rule from the next answer on.', denied: 'Denied: Thiran will not use this rule.',
      off: 'Switched off: Thiran no longer uses this rule.' }[status]);
  }
}

async function checkLessonsBadge() {
  if (!improveOn()) return;
  try {
    const res = await api('/api/lessons', {});
    if (res.ok) {
      const data = await res.json();
      state.lessonsCanChange = data.can_change;
      showLessonsBadge(data.lessons || []);
    }
    state.night = await nightCall({});
  } catch (e) { /* the badge and banner are only hints */ }
  updateBanner();
  if (!state.learningShown) {  // first time only; a new chat redraws it
    state.learningShown = true;
    renderLearning();
    refreshSidebar();
  }
}

// ---------------------------------------------------------------- status banner (under the top bar)
// Only when there is something to say, most important first: Thiran is starting, a night shift runs, new rules wait,
// a finished night shift has an unread report.

const BANNER_ICONS = {
  hourglass: '<svg viewBox="0 0 24 24"><path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9"/></svg>',
  moon: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5h.01"/></svg>',
  alert: '<svg viewBox="0 0 24 24"><path d="M12 3.5L2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.3"/></svg>',
};

// What to do when the brain did not start, in plain words (engine.py's messages; owner, 2026-10-17).
function brainHelp(error) {
  const e = String(error || '');
  if (/^Missing file/.test(e)) return 'A file Thiran needs is missing. Install Thiran AI again to put it back.';
  if (/took too long/.test(e)) return 'It took too long to load. Restart the AI. If it happens again, restart the laptop.';
  return 'The graphics card may be busy. Close games and video programs, then restart the AI.';
}

function updateBanner() {
  const box = $('#statusBanner');
  const engine = state.status && state.status.engine;
  const night = state.night && state.night.running ? state.night : null;
  const waiting = state.waitingRules || 0;
  // A finished night shift whose report has not been opened yet (the report marks itself as seen).
  const done = state.night && !state.night.running ? state.night : null;
  const reportReady = done && done.summary && done.finished && done.finished > store.get('nightSeen', 0) ? done : null;
  $('#improveBtn').classList.toggle('beating', !!night);
  let show = null;
  if (engine && engine.state === 'loading') {
    show = { icon: 'hourglass', title: 'Thiran is starting', note: 'Its brain is loading. This takes about 20 seconds.' };
  } else if (engine && engine.state === 'error') {
    show = { icon: 'alert', bad: true, title: "Thiran's brain did not start", note: brainHelp(engine.error), detail: engine.error,
      action: ['Restart the AI', () => restartAI(true)] };
  } else if (night) {
    const end = night.plan && night.plan.length ? clock(night.plan[night.plan.length - 1][2]) : '';
    show = { icon: 'moon', title: 'Night shift running',
      note: `Thiran is practising and testing new rules${end ? ' until ' + end : ''}. Nothing changes until you approve.`,
      action: state.lessonsCanChange ? ['Stop', async () => { await stopNight(); await checkLessonsBadge(); }] : null };
  } else if (waiting) {
    show = { icon: 'info', calm: true, title: `${waiting} new rule${waiting > 1 ? 's wait' : ' waits'} for you`,
      note: 'Thiran tested them. Read them and decide.', action: ['Open Improve Thiran', () => openLessons('rules')] };
  } else if (reportReady) {
    const s = reportReady.summary;
    const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    show = { icon: 'moon', calm: true, title: 'The night shift finished',
      note: `${many(s.rounds, 'practice round')}, ${many(s.mistakes, 'mistake')} found, ${s.looked_at} looked at closely. ` +
        (s.waiting ? `${s.waiting} new rule${s.waiting > 1 ? 's wait' : ' waits'} for you.` : 'None needs your decision.'),
      action: ['See the report', () => openLessons('night')] };
  }
  box.hidden = !show;
  if (!show) return;
  const key = show.title + (show.detail || '');
  if (box.dataset.key === key) return;  // same message: leave it alone, so it does not animate again
  box.dataset.key = key;
  box.classList.toggle('calm', !!show.calm);
  box.classList.toggle('bad', !!show.bad);
  $('#bannerIcon').innerHTML = BANNER_ICONS[show.icon];
  $('#bannerTitle').textContent = show.title;
  $('#bannerNote').textContent = show.note;
  $('#bannerDetail').hidden = !show.detail;
  $('#bannerDetail').textContent = show.detail || '';
  const btn = $('#bannerAction');
  btn.hidden = !show.action;
  if (show.action) {
    if ((btn.querySelector('.hb-text') || btn).textContent !== show.action[0]) btn.textContent = show.action[0];  // same words: keep it
    btn.onclick = show.action[1];
  }
}

function saveSettings() { store.set('settings', state.settings); }


const boardInfo = (fqbn) => (state.status ? state.status.boards.find((b) => b.fqbn === fqbn) : null);

// Fill "My board" with the boards of one area, keeping the current board when it belongs to the area.
function fillBoards(areaKey, want) {
  const st = state.status;
  const area = st && (st.areas || []).find((a) => a.key === areaKey);
  const keys = area ? area.boards : (st ? st.boards.map((b) => b.fqbn) : []);
  const select = $('#boardSelect');
  const keep = keys.includes(want) ? want : keys.includes(select.value) ? select.value : keys.includes(state.settings.board) ? state.settings.board : keys[0];
  select.innerHTML = '';
  for (const key of keys) {
    const b = boardInfo(key);
    if (!b) continue;
    const o = document.createElement('option');
    o.value = b.fqbn;
    o.textContent = b.name + (b.compile ? '' : b.python ? ' (Python grammar check)' : ' (code is not compile-checked yet)');
    o.selected = b.fqbn === keep;
    select.append(o);
  }
}

// The learning area is chosen in the sidebar (area switcher); Settings keeps the board of that area.
// "My board" shows the boards of this chat's area with the chat's own board chosen; readSettings changes the board
// only when the learner changes it here.
function showBoards() {
  const now = chatNow();
  fillBoards(now.area, now.board);
  state.boardShown = $('#boardSelect').value;
}

function openSettings() {
  const s = state.settings;
  document.querySelectorAll('input[name="level"]').forEach((r) => { r.checked = r.value === s.level; });
  showLevelNote();
  $('#boardSelect').innerHTML = '';
  showBoards();
  $('#setupSelect').value = s.setup;
  $('#aboutInput').value = s.about;
  $('#guideMode').checked = s.guide;
  $('#autoCheck').checked = s.autoCheck;
  $('#saveOnLaptop').checked = s.saveOnLaptop;
  showView('settings');
  checkLessonsBadge();
}

// Only the chosen mode's explanation shows; the other two keep their place, so nothing below moves.
function showLevelNote() {
  const level = document.querySelector('input[name="level"]:checked');
  document.querySelectorAll('#levelNote .ln').forEach((s) => s.classList.toggle('on', !!level && s.dataset.level === level.value));
}

function readSettings() {
  const level = document.querySelector('input[name="level"]:checked');
  if (level) state.settings.level = level.value;
  showLevelNote();
  state.settings.setup = $('#setupSelect').value;
  const chosen = $('#boardSelect').value;
  if (chosen && chosen !== state.boardShown) {  // the learner changed "My board": this chat and later chats use it
    state.settings.board = chosen;
    if (/^arduino:avr:/.test(chosen)) state.settings.arduinoBoard = chosen;
    state.boardNow = chosen; store.set('boardNow', chosen);
    state.boardShown = chosen;
  }
  state.settings.about = $('#aboutInput').value.trim();
  state.settings.guide = $('#guideMode').checked;
  state.settings.autoCheck = $('#autoCheck').checked;
  state.settings.saveOnLaptop = $('#saveOnLaptop').checked;
  saveSettings();
  if (state.status) renderStatus();
}

// ---------------------------------------------------------------- small helpers

let toastTimer = null;
// Thiran's own question window (owner, 2026-10-17: never the system's grey box). Resolves true for the yes button;
// Esc, Cancel or a click outside answer no. danger: the yes button is red (it stops, deletes or clears something).
// The buttons answer at once: a dialog's "close" event comes later, and one from the question before must not answer
// the next question (it is ignored while a question is showing).
function ask({ title, text = '', yes, no = 'Cancel', danger = false }) {
  const sheet = $('#askSheet');
  $('#askTitle').textContent = title;
  $('#askText').textContent = text;
  $('#askText').hidden = !text;
  const y = $('#askYes');
  y.textContent = yes;
  y.classList.toggle('danger', danger);
  y.classList.toggle('go', !danger);
  $('#askNo').textContent = no;
  return new Promise((resolve) => {
    let answered = false;
    const answer = (yesNo) => {
      if (answered) return;
      answered = true;
      sheet.removeEventListener('close', onClose);
      if (sheet.open) sheet.close();
      resolve(yesNo);
    };
    const onClose = () => { if (!sheet.open) answer(false); };  // Esc or a click outside
    sheet.addEventListener('close', onClose);
    y.onclick = () => answer(true);
    $('#askNo').onclick = () => answer(false);
    sheet.showModal();
  });
}

// A short message: slides in at the bottom right, slides away after a while (a new one just takes its place).
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('in');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('in'), 3500);
}

function copyText(text) {
  // The modern clipboard needs https/localhost and permission; the old method works on phones over http.
  const legacy = () => {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'offscreen';
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; } finally { area.remove(); }
    return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
  };
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).catch(legacy);
  return legacy();
}

function autosize() {
  const t = $('#input');
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 160) + 'px';
  t.style.overflowY = t.scrollHeight > 160 ? 'auto' : 'hidden';
}

function submit() {
  if (state.busy) { if (state.abort) state.abort.abort(); return; }
  const text = $('#input').value;
  const image = state.pendingImage;
  const quotes = state.quotes.map((q) => ({ text: q.text, from: q.from, reply: (q.reply || '').trim() }));
  if (!text.trim() && !image && !quotes.some((q) => q.reply)) return;  // lines alone need at least one reply
  $('#input').value = '';
  autosize();
  clearPhoto();
  send(text || (image && !quotes.length ? 'Please look at this photo.' : ''), { image, quotes, sentQuotes: true });
}

// ---------------------------------------------------------------- wiring up

function init() {
  watchScroll();
  $('#lockForm').addEventListener('submit', unlock);
  $('#sendBtn').addEventListener('click', submit);
  $('#input').addEventListener('input', autosize);
  $('#input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !touch) { e.preventDefault(); submit(); }
    // Tab or the right arrow takes the predicted message (only into an empty box)
    if ((e.key === 'Tab' || e.key === 'ArrowRight') && predict.text && !$('#input').value && !e.shiftKey) {
      e.preventDefault();
      $('#input').value = predict.text;
      if (predict.shown) predict.shown.tabbed = true;
      showPrediction('');
      autosize();
    }
  });
  $('#photoBtn').addEventListener('click', () => $('#photoInput').click());
  $('#photoInput').addEventListener('change', onPhotoChosen);
  $('#previewRemove').addEventListener('click', clearPhoto);

  $('#input').dataset.ph = $('#input').getAttribute('placeholder') || '';
  $('#input').addEventListener('blur', () => { if (state.askNote) { state.askNote = ''; paintPlaceholder(); } });
  $('#quoteStrips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-q]');
    if (!b) return;
    state.quotes.splice(Number(b.dataset.q), 1);
    renderQuotes();
    $('#input').focus();
  });
  $('#quoteStrips').addEventListener('input', (e) => {
    const t = e.target.closest('textarea');
    if (t) { state.quotes[Number(t.dataset.r)].reply = t.value; growBox(t); }
  });
  // Enter moves on to the next line's box, then the main box; Ctrl+Enter sends; Shift+Enter is a new line.
  $('#quoteStrips').addEventListener('keydown', (e) => {
    const t = e.target.closest('textarea');
    if (!t || e.key !== 'Enter' || e.shiftKey) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) { submit(); return; }
    const next = $('#quoteStrips').querySelectorAll('textarea')[Number(t.dataset.r) + 1];
    (next || $('#input')).focus();
  });
  $('#planToggle').checked = !!state.settings.planFirst;
  document.querySelectorAll('.m3').forEach((l) => {  // the handle grows and the ring darkens while pressed
    l.addEventListener('pointerdown', () => l.classList.add('pressed'));
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => l.addEventListener(ev, () => l.classList.remove('pressed')));
  });
  $('#planToggle').addEventListener('change', (e) => { state.settings.planFirst = e.target.checked; saveSettings(); });
  wireSelection();
  wirePlanning();
  $('#thinkToggle').checked = state.settings.think;
  $('#thinkToggle').addEventListener('change', (e) => { state.settings.think = e.target.checked; saveSettings(); });

  $('#modelBtn').addEventListener('click', () => {
    if (!state.status) return;
    renderModelList();
    $('#modelSheet').showModal();
  });
  $('#settingsBtn').addEventListener('click', () => { closeSidebarOnPhone(); openSettings(); });
  $('#pageSettings').addEventListener('change', readSettings); // each change is saved right away
  // Send report: the tick boxes change the text at once; Copy and Save use exactly that text.
  $('#sendReports').addEventListener('change', (e) => {
    const box = e.target.closest('[data-report]');
    if (!box) return;
    if (box.checked) state.sendPick.add(box.dataset.report); else state.sendPick.delete(box.dataset.report);
    paintSend();
  });
  $('#sendGithub').addEventListener('click', sendToGithub);
  // Run one step now, and the live log's buttons.
  $('#practiceNow').addEventListener('click', () => startTask({ name: 'practice', hours: Number($('#practiceHours').value) }));
  $('#rulesNow').addEventListener('click', () => startTask({ name: 'rules' }));
  $('#opStop').addEventListener('click', () => (state.night && state.night.running ? stopNight() : stopTask()));
  $('#nightBtn').addEventListener('click', async () => { state.nightFormOpen = !state.nightFormOpen; await renderNight(); });
  $('#opHow').addEventListener('click', () => {
    const box = $('#opHowText');
    box.hidden = !box.hidden;
    $('#opHow').setAttribute('aria-expanded', String(!box.hidden));
  });
  $('#liveRaw').addEventListener('click', () => { live.raw = !live.raw; store.set('liveRaw', live.raw); paintLiveBody(true); paintLiveHead(); });
  // Scrolling up to read stops following new lines; back at the bottom, it follows again.
  $('#liveBody').addEventListener('scroll', () => {
    const b = $('#liveBody');
    live.follow = b.scrollHeight - b.scrollTop - b.clientHeight < 30;
  }, { passive: true });
  $('#sendSave').addEventListener('click', saveReportFile);
  $('#lockBtn').addEventListener('click', lockDevice);
  // Improve Thiran's details: a click opens one (and closes it again).
  document.querySelectorAll('#pageImprove .op-fold').forEach((t) => t.addEventListener('click', () => showImproveTab(t.dataset.tab, true)));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.view === 'improve') pollStats(); });

  // Sidebar: the menu button, the area switcher, recent chats, search (Ctrl+K) and Settings (Ctrl+,).
  setSidebar(false);
  $('#panelBtn').addEventListener('click', () => setSidebar(!sidebarIsOpen()));
  $('#sidebar').addEventListener('click', () => { if ($('#app').classList.contains('rail')) setSidebar(true); });
  wireTopBar();
  wireKural();
  wireWindow();
  wireOrb();
  $('#sideScrim').addEventListener('click', () => setSidebar(false));
  $('#areaBtn').addEventListener('click', (e) => { e.stopPropagation(); toggleAreaMenu(); });
  $('#areaMenu').addEventListener('click', (e) => { const b = e.target.closest('[data-area]'); if (b) setArea(b.dataset.area); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#areaSwitch')) toggleAreaMenu(false); });
  $('#recentChats').addEventListener('click', (e) => {
    const del = e.target.closest('[data-delete]');
    if (del) {
      const c = (recentChats || []).find((x) => x.id === del.dataset.delete);
      if (c) deleteChat(c);
      return;
    }
    const open = e.target.closest('[data-chat]');
    if (open) loadChat(open.dataset.chat);
  });
  $('#searchBtn').addEventListener('click', () => { closeSidebarOnPhone(); openSearch(); });
  $('#searchInput').addEventListener('input', (e) => renderSearch(e.target.value));
  $('#searchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const first = $('#searchResults .side-item'); if (first) first.click(); }
  });
  $('#searchResults').addEventListener('click', (e) => {
    const b = e.target.closest('.side-item');
    if (!b) return;
    closeSearch();
    if (b.dataset.chat) loadChat(b.dataset.chat);
    else { const action = SEARCH_ACTIONS.find((a) => a[0] === b.dataset.action); if (action) action[2](); }
  });
  $('#searchBox').addEventListener('click', (e) => { if (e.target === $('#searchBox')) closeSearch(); });
  document.addEventListener('keydown', (e) => {
    if ($('#app').hidden) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); }
    else if (mod && e.key === ',') { e.preventDefault(); openSettings(); }
    else if (e.key === 'Escape') {
      // One layer at a time: search, the area menu, a page (back to the chat), then the drawer on a phone.
      if (!$('#searchBox').hidden) closeSearch();
      else if ($('#areaSwitch').classList.contains('open')) toggleAreaMenu(false);
      else if (document.querySelector('dialog[open]')) return;  // the dialog closes itself
      else if (state.view && state.view !== 'chat') showView('chat');
      else if (work.open && !document.querySelector('.lab, .pic-viewer')) closeWork();
      else closeSidebarOnPhone();
    }
  });
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

  $('#improveBtn').addEventListener('click', () => { closeSidebarOnPhone(); openLessons(); });
  $('#newBtn').addEventListener('click', async () => {
    if (state.busy) { showView('chat'); toast('Wait until the current answer is finished.'); return; }
    showView('chat');
    const had = state.messages.length > 0;
    const kept = had && await flushSync();
    if (had && !kept && !await ask({ title: 'Start a new chat?', text: 'This chat could not be saved to Recent chats, so it will be cleared.', yes: 'Start a new chat', danger: true })) return;
    state.messages = [];
    clearNext();
    clearPrediction();
    state.chatId = uid();
    store.set('chatId', state.chatId);
    state.pick = 'auto'; store.set('pick', 'auto');  // a new chat starts on Automatic
    state.boardNow = ''; store.set('boardNow', '');
    save();
    renderAll();
    renderLearning();
    closeSidebarOnPhone();
    refreshSidebar();
    navNote();
    if (kept) toast('Chat saved');
  });


  const messageOf = (node) => state.messages.find((x) => x.id === node.closest('.msg').dataset.id);
  $('#chat').addEventListener('click', (e) => {
    const fix = e.target.closest('.fix-toggle');
    if (fix) {
      const m = messageOf(fix);
      if (m) { if (!fixOpen.delete(m.id)) fixOpen.add(m.id); paint(m); }
      return;
    }
    const act = e.target.closest('.mact');
    if (act) {
      const m = messageOf(act);
      if (m) messageAction(m, act.dataset.act, act);
      return;
    }
    const go = e.target.closest('.lab-go');
    if (go) {
      const m = messageOf(go);
      if (m) openLab(m);
      return;
    }
    const open = e.target.closest('.pic-open');
    if (open) {
      const m = messageOf(open);
      if (m) { m.picOpen = true; save(); paint(m); }
      return;
    }
    const mark = e.target.closest('.blank-check, .blank-show');
    if (mark) {
      const m = messageOf(mark);
      if (m) markBlanks(m, mark.closest('.code'), mark.classList.contains('blank-show'));
      return;
    }
    const btn = e.target.closest('.copy');
    if (!btn) return;
    const code = codeTextOf(btn.closest('.code').querySelector('pre code'));
    copyText(code).then(() => {
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
    }, () => toast('Could not copy. Long-press the code to select it.'));
  });
  // Remember what the learner types in a blank, so a repaint (or a reload) does not lose it.
  let blankSaveTimer = null;
  $('#chat').addEventListener('input', (e) => {
    if (!e.target.matches('input.blank')) return;
    const m = messageOf(e.target);
    if (!m) return;
    m.blanks = m.blanks || {};
    const old = m.blanks[e.target.dataset.key] || {};
    m.blanks[e.target.dataset.key] = { v: e.target.value, s: '', ...(old.t ? { t: old.t } : {}) };
    scheduleWork();
    e.target.classList.remove('ok', 'bad', 'shown');
    clearTimeout(blankSaveTimer);
    blankSaveTimer = setTimeout(save, 500);
  });
  $('#chat').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('input.blank')) return;
    e.preventDefault();
    const m = messageOf(e.target);
    if (m) markBlanks(m, e.target.closest('.code'), false);
  });

  if (state.code) showApp();
  else showLock();
}

// ---------------------------------------------------------------- top bar
// Owner's choice, after the Claude app's bar (design/previews/step19-top-bar.html): the menu, the side menu button,
// back and forward, Chats | Improve Thiran, the learning area and board, where you are, the AI, the live log, more,
// and in the Thiran AI window the window's own buttons.

// Back and forward: the pages and chats opened, like a browser's.
const nav = { list: [], at: -1, moving: false, hold: false };

function navNote() {
  if (nav.moving || nav.hold) return;
  const here = { view: state.view || 'chat', chat: state.chatId || null };
  const last = nav.list[nav.at];
  if (last && last.view === here.view && (here.view !== 'chat' || last.chat === here.chat)) return;
  nav.list = nav.list.slice(0, nav.at + 1).concat([here]).slice(-50);
  nav.at = nav.list.length - 1;
  paintNav();
}

function paintNav() {
  $('#backBtn').disabled = nav.at <= 0;
  $('#fwdBtn').disabled = nav.at >= nav.list.length - 1;
}

async function navGo(step) {
  const to = nav.list[nav.at + step];
  if (!to || (state.busy && to.chat && to.chat !== state.chatId)) return;  // an answer keeps its chat; pages and its own chat stay reachable
  nav.at += step;
  nav.moving = true;
  try {
    if (to.view === 'settings') openSettings();
    else if (to.view === 'improve') await openLessons();
    else if (to.view === 'log') await openLog();
    else if (to.chat && to.chat !== state.chatId && recentChats.some((c) => c.id === to.chat)) await loadChat(to.chat);
    else showView('chat');
  } finally {
    nav.moving = false;
    paintNav();
  }
}

// The ≡ menu (owner, 2026-10-16: one menu; Settings and Lock are in the side menu): a click elsewhere or Esc closes it.
const BAR_MENUS = { menuBtn: 'mainMenu' };
function closeBarMenus(except) {
  Object.entries(BAR_MENUS).forEach(([b, m]) => {
    if (m === except) return;
    $('#' + m).hidden = true;
    $('#' + b).setAttribute('aria-expanded', 'false');
  });
}
const BAR_ACTIONS = {
  smaller: () => stepTextSize(-1),
  bigger: () => stepTextSize(1),
  saveChat: () => saveChat(),
  folder: () => desk.api && desk.api.open_folder(),
  restart: () => restartAI(),
  keys: () => $('#keysSheet').showModal(),
  about: () => openAbout(),
  settings: () => openSettings(),
  lock: () => lockDevice(),
  quit: () => quitThiran(),  // closes Thiran completely (the window's ✕ sends it by the clock)
  idea: () => openIdea(),
  log: () => { closeSidebarOnPhone(); openLog(); },
};
const KEEP_MENU_OPEN = new Set(['smaller', 'bigger']);  // try the text size while the menu stays open

// Text size (≡ menu): the page's letters from 16 to 22 px; 18 is Thiran's normal size. Kept on this device.
const TEXT_SIZES = [16, 18, 20, 22];
function applyTextSize() { document.documentElement.style.setProperty('--text-size', `${store.get('textSize', 18)}px`); }
function stepTextSize(step) {
  const now = TEXT_SIZES.indexOf(store.get('textSize', 18));
  const size = TEXT_SIZES[Math.max(0, Math.min(TEXT_SIZES.length - 1, (now < 0 ? 1 : now) + step))];
  store.set('textSize', size);
  applyTextSize();
  toast(size === 18 ? 'Text size: normal' : `Text size: ${size > 18 ? 'bigger' : 'smaller'} (${size} px)`);
}
applyTextSize();

// Save this chat as a file: the questions and answers as plain text with Markdown, nothing else.
function saveChat() {
  const said = state.messages.filter((m) => !m.kind && (m.role === 'user' || m.text));
  if (!said.length) { toast('This chat is still empty.'); return; }
  const lines = [`# ${chatTitle()}`, '', `A Thiran AI chat, saved ${new Date().toLocaleString()}.`, ''];
  for (const m of said) lines.push(m.role === 'user' ? '**You:**' : '**Thiran:**', '', (m.role === 'user' ? quotedText(m) : m.text) || '(a photo)', '');
  const name = chatTitle().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'chat';
  saveTextFile(`thiran-ai-chat-${name}.md`, lines.join('\n'));
}

// Quit (the ≡ menu, the first-close message): while a night shift or practice runs, Thiran asks first in its own window
// and tells the laptop window it did, so desktop.py does not ask again (owner, 2026-10-17: never Windows' grey box).
async function quitThiran() {
  if (!desk.api) return;
  let task = {};
  try { task = await tasksCall({}); } catch (e) { /* Improve is off or not on the laptop: nothing runs */ }
  if (task.running && !await askStopForQuit(task.label)) return;
  desk.api.quit(Boolean(task.running));
}

const askStopForQuit = (what) => ask({ title: `${what || 'A night shift'} is running`,
  text: 'Quitting stops it. What was done so far is kept.', yes: 'Quit and stop it', no: 'Keep running', danger: true });

// Quit in the tray menu while something runs: the laptop window (desktop.py ask_quit) asks through this. It returns
// true at once (the question is showing); "Quit and stop it" then quits.
function askQuitBusy(what) {
  askStopForQuit(what).then((yes) => { if (yes && desk.api) desk.api.quit(true); });
  return true;
}

// Restart the AI (≡ menu), when Thiran seems stuck: the same brain loads again; chats stay.
async function restartAI(sure) {
  if (state.busy) { toast('Wait until the current answer is finished.'); return; }
  const model = currentModel() && currentModel().key;
  if (!model || !(sure || await ask({ title: 'Restart the AI?', text: 'It takes about 20 seconds. Your chats stay.', yes: 'Restart' }))) return;
  try {
    const res = await api('/api/switch', { model, restart: true });
    state.status = await res.json();
    renderStatus();
    refreshStatus();
  } catch (e) {
    if (e.message !== 'locked') toast('Could not restart: ' + e.message);
  }
}

// The AI that runs, or (when none does) the first one Thiran knows.
function currentModel() {
  const st = state.status;
  return st ? st.models.find((m) => m.key === st.engine.model) || st.models[0] : null;
}

// The Thirukural under the name (About): the English shows with a scrambling reveal. Written for this app in plain
// JavaScript; no code was copied from anywhere. The translation is our own wording.
const KURAL_EN = 'As the sand well gives water in the measure that you dig, so knowledge grows in the measure that you learn.';
function wireKural() {
  const btn = $('#kuralBtn'), box = $('#kuralEn'), out = $('#kuralScr');
  if (!btn || !box || !out) return;
  const CHARS = '_!X$0-+*#';
  const rnd = (prev) => { let c; do { c = CHARS[Math.floor(Math.random() * CHARS.length)]; } while (c === prev); return c; };
  let timer = null, shown = false;
  const stop = () => { clearInterval(timer); timer = null; };
  // Phase 1: every letter turns into random characters, one more letter each step.
  // Phase 2: the real letters appear one by one, with a cursor between them.
  function scramble(text) {
    const n = text.length;
    let step = 0, phase = 1;
    stop();
    timer = setInterval(() => {
      if (phase === 1) {
        const cur = Math.min(step + 1, n), chars = [];
        for (let i = 0; i < cur; i++) chars.push(rnd(i > 0 ? chars[i - 1] : undefined));
        for (let i = cur; i < n; i++) chars.push(' ');
        out.textContent = chars.join('');
        if (step < n * 2 - 1) step++; else { phase = 2; step = 0; }
      } else {
        const revealed = Math.floor(step / 2), chars = [];
        for (let i = 0; i < revealed && i < n; i++) chars.push(text[i]);
        if (revealed < n) chars.push(step % 2 === 0 ? '_' : rnd());
        for (let i = chars.length; i < n; i++) chars.push(rnd());
        out.textContent = chars.join('');
        if (step < n * 2 - 1) step++; else { out.textContent = text; stop(); }
      }
    }, 12);
  }
  const setOpen = (open) => {
    box.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    btn.querySelector('.kural-label').textContent = open ? 'Hide' : 'Show English';
  };
  btn.addEventListener('click', () => {
    const open = box.hidden;
    setOpen(open);
    if (!open) { stop(); return; }
    if (!shown) { shown = true; scramble(KURAL_EN); } else { stop(); out.textContent = KURAL_EN; }
  });
  $('#aboutSheet').addEventListener('close', () => { stop(); setOpen(false); });
}

function openAbout() {
  const st = state.status, model = currentModel(), on = st && st.engine.state === 'ready';
  $('#aboutVersion').textContent = st && st.version ? `Version ${st.version} · before the first release` : '';
  $('#aboutName').textContent = model ? model.name : 'Thiran';
  $('#aboutBrain').textContent = model ? model.brain || model.about : '';
  $('#aboutNow').innerHTML = on ? '<span class="on">●</span> online'
    : `<span class="off">●</span> ${st && st.engine.state === 'loading' ? 'waking up' : 'not running'}`;
  $('#aboutSheet').showModal();
}

function wireTopBar() {
  Object.entries(BAR_MENUS).forEach(([b, m]) => $('#' + b).addEventListener('click', (e) => {
    e.stopPropagation();
    const open = $('#' + m).hidden;
    closeBarMenus(m);
    toggleAreaMenu(false);
    $('#' + m).hidden = !open;
    $('#' + b).setAttribute('aria-expanded', String(open));
    if (open) $('#' + m).querySelector('[role="menuitem"]:not([hidden]), button:not([hidden])').focus();
  }));
  document.querySelectorAll('.mbar-pop').forEach((menu) => {
    menu.addEventListener('click', (e) => {
      const item = e.target.closest('[data-do]');
      if (!item) return;
      if (!KEEP_MENU_OPEN.has(item.dataset.do)) closeBarMenus();
      BAR_ACTIONS[item.dataset.do]();
    });
    menu.addEventListener('keydown', (e) => {  // arrow keys move through the items
      const items = [...menu.querySelectorAll('button:not([hidden])')];
      const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
      }
    });
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.mbar-menu')) closeBarMenus(); });
  document.addEventListener('keydown', (e) => {
    const open = Object.entries(BAR_MENUS).find(([, m]) => !$('#' + m).hidden);
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeBarMenus();
      $('#' + open[0]).focus();
    } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !$('#app').hidden) {
      e.preventDefault();
      navGo(e.key === 'ArrowLeft' ? -1 : 1);
    }
  }, true);

  $('#backBtn').addEventListener('click', () => navGo(-1));
  $('#fwdBtn').addEventListener('click', () => navGo(1));
  initSky();
  initWork();
  initFirstClose();
  initFeedback();
  initStar();
  $('#logPractice').addEventListener('click', async () => {  // Improve Thiran's live log (not in the download)
    await openLessons();
    $('#liveLog').scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  navNote();  // the page Thiran opens on is where Back leads in the end
}

// ---------------------------------------------------------------- the Thiran AI window
// In the app window (desktop.py, pywebview) the top bar is the window's title bar: its own buttons, the empty bar
// moves the window (a double-click makes it bigger or smaller), and the thin edges resize it. In a web browser none
// of this shows.
const desk = { api: null };

// ---------------------------------------------------------------- feedback to Thiran's maker
// Owner's design (design/previews/step36-feedback.html): "Something wrong?" on each finished answer sends that one
// question with the complete technical report of its answers (every answer and correction round, the app's checks,
// Thiran's version and the settings that shape answers); "Suggest an improvement" (≡ menu) sends an idea. Never
// chats, "About me", names or the access code. The learner's own email app sends it (the report is also copied, for a
// laptop without one, or one that cuts long links). Hidden until config.json names the address (reports_email).
const MAILTO_MAX = 1900;  // longer mailto links are cut off by some email apps: then the report is pasted
const feedback = { answer: null };

function reportsTo() { return (state.status && state.status.reports) || ''; }

function openWrong(m) {
  feedback.answer = m;
  $('#wrongWhat').querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', 'false'));
  $('#wrongNote').value = '';
  $('#wrongSheet').showModal();
}

function openIdea() {
  $('#ideaNote').value = '';
  $('#ideaSheet').showModal();
}

// One answer's app checks, in words (app.js runChecks, checkPython: bot.checks by code block).
function checkLines(m) {
  return Object.entries(m.checks || {}).map(([k, c]) => {
    const what = `${c.python ? 'Python program' : 'Sketch'} (code block ${Number(k) + 1})`;
    const repaired = (c.repairs || []).length ? ` (the app repaired: ${c.repairs.map((r) => `${r.fix}, line ${r.line}`).join('; ')})` : '';
    if (c.state === 'ok') return `- ${what}: passed${c.board ? ' for ' + c.board : ''}${repaired}`;
    if (c.state === 'other') return `- ${what}: not checked (code for ${c.board || 'another board'})`;
    if (c.state === 'warn') return `- ${what}: mistake checker: ${(c.lint || []).join(' | ')}${repaired}`;
    if (c.state === 'bad') {
      return `- ${what}: ${c.python ? 'grammar error' : c.missing_library ? 'needs library ' + c.missing_library : 'compile error'}: ` +
        `${(c.errors || '').trim().slice(0, 1500)}${repaired}`;
    }
    return `- ${what}: ${c.state}`;
  });
}

function reportFor(kind) {
  const st = state.status || {};
  const version = `Thiran AI ${st.version || ''}`.trim();
  if (kind === 'idea') return { subject: 'Thiran: an idea', body: `${$('#ideaNote').value.trim() || '(no words)'}\n\n(${version})` };
  const m = feedback.answer;
  const all = state.messages;
  let q = all.indexOf(m);
  while (q > 0 && !(all[q].role === 'user' && !all[q].kind)) q--;
  const asked = all[q] && all[q].role === 'user' ? all[q] : null;
  let end = q + 1;
  while (end < all.length && !(all[end].role === 'user' && !all[end].kind)) end++;
  const chip = $('#wrongWhat .chip[aria-pressed="true"]');
  const what = chip ? chip.textContent : 'Something wrong';
  const note = $('#wrongNote').value.trim();
  const s = state.settings;
  const model = (st.models || []).find((x) => x.key === (st.engine || {}).model);
  const board = boardInfo(m.board || chatNow().board);
  const answers = all.slice(q + 1, end).filter((x) => x.role === 'assistant');
  const lines = [`What went wrong: ${what}`];
  if (note) lines.push(`Note: ${note}`);
  lines.push('', '== About this report ==',
    `${version} · AI brain: ${(m.meta && m.meta.model) || (model ? model.name : '?')} · Board: ${board ? board.name : m.board || '?'} · Level: ${s.level} · ` +
    `Area: ${m.area || AreaPick.areaOfBoard(m.board) || chatNow().area} · Learn by doing: ${s.guide ? 'on' : 'off'} · Think harder: ${s.think && !m.planFirst ? 'on' : 'off'} · ` +
    `Parts: ${s.setup || '?'}`,
    'No name, no "About me", no other chats and no access code are in this report.',
    '', '== The question ==', asked ? (quotedText(asked) || '') + (asked.image ? '\n(with a photo, not included)' : '') : '(none)',
    '', '== What happened ==');
  let n = 0;
  for (const x of all.slice(q + 1, end)) {
    if (x.role === 'user') {  // the app's own check report, sent to Thiran to fix its answer
      lines.push('', "-- The app's check report, sent to Thiran to fix it --", x.text || '');
      continue;
    }
    n++;
    const info = [x.meta && x.meta.model, x.meta && x.meta.speed && `${x.meta.speed} tokens/s`, x.stopped && 'stopped',
      x.cutOff && 'hit the length limit', x.error && `error: ${x.error}`, x === m && 'THE ANSWER REPORTED'].filter(Boolean);
    lines.push('', `-- Thiran's answer ${n} of ${answers.length}${info.length ? ' · ' + info.join(' · ') : ''} --`, x.text || '');
    const checks = checkLines(x);
    if (checks.length) lines.push('', "The app's checks:", ...checks);
  }
  return { subject: `Thiran report: ${what}`, body: lines.join('\n') };
}

async function sendReport(kind) {
  const to = reportsTo();
  if (!to) return;
  const { subject, body } = reportFor(kind);
  const copied = await copyText(`To: ${to}\nSubject: ${subject}\n\n${body}`).then(() => true, () => false);
  let url = `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const long = url.length > MAILTO_MAX;
  if (long) url = `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent('Paste the report here (Ctrl+V): Thiran copied it for you.\n\n')}`;
  let opened = true;
  if (desk.api && desk.api.open_mail) opened = !!(await desk.api.open_mail(url));
  else window.location.href = url;
  if (!opened) {  // the window stays open: Copy the report is right there
    toast(copied ? `No email app on this laptop. The report is copied: paste it into any email to ${to}.`
      : 'No email app on this laptop. Use Copy the report below.');
    return;
  }
  $(kind === 'idea' ? '#ideaSheet' : '#wrongSheet').close();
  toast(long ? 'Your email app is open. Paste the report (Ctrl+V), then press Send.' : 'Your email app is open with the report. Press Send there.');
}

function copyReport(kind) {
  const to = reportsTo();
  const { subject, body } = reportFor(kind);
  copyText(`To: ${to}\nSubject: ${subject}\n\n${body}`).then(() => toast(`Copied. Paste it into any email to ${to}.`),
    () => toast('Could not copy. Try again.'));
}

function initFeedback() {
  $('#chat').addEventListener('click', (e) => {
    const flag = e.target.closest('.flag[data-report]');
    const m = flag && state.messages.find((x) => x.id === flag.dataset.report);
    if (m) openWrong(m);
  });
  $('#wrongWhat').addEventListener('click', (e) => {  // one choice, or none
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const on = chip.getAttribute('aria-pressed') !== 'true';
    $('#wrongWhat').querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', 'false'));
    chip.setAttribute('aria-pressed', String(on));
  });
  document.querySelectorAll('[data-mail]').forEach((b) => b.addEventListener('click', () => sendReport(b.dataset.mail)));
  document.querySelectorAll('[data-copy-report]').forEach((b) => b.addEventListener('click', () => copyReport(b.dataset.copyReport)));
}

// Closing the window keeps Thiran running by the clock (owner, 2026-10-12; design/previews/step35-tray-first-close.html).
// The first time, desktop.py asks the page to explain it, once: "Got it" (also Esc, or a click outside it) sends the
// window to the clock, "Quit Thiran AI" closes Thiran completely. The little picture shows this laptop's own time.
function firstClose() {
  const note = $('#trayNote');
  if (!desk.api) return false;
  if (!note.open) {
    const now = new Date();
    $('#trayTime').textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('#trayDate').textContent = now.toLocaleDateString();
    note.returnValue = '';
    note.showModal();
  }
  return true;
}

function initFirstClose() {
  const note = $('#trayNote');
  $('#trayGot').addEventListener('click', () => note.close('tray'));
  $('#trayQuit').addEventListener('click', () => note.close('quit'));
  note.addEventListener('close', () => {
    if (!desk.api) return;
    if (note.returnValue === 'quit') quitThiran();
    else desk.api.to_tray();
  });
}

// ---------------------------------------------------------------- a star on GitHub (owner, 19 Dec 2026)
// After 30 minutes of real use (a minute counts only when the learner typed, clicked or scrolled in it; added up
// across days), Thiran asks once, when an answer has finished, for a star on GitHub (reports/ui-review-2026-12-19/
// star-popup.jpg). Shown once, whichever button is pressed. The star button opens the project page in the learner's
// own browser, where they star it themselves; Thiran sends nothing.
const STAR_URL = 'https://github.com/imtonyhere/thiran-ai';
const STAR_MINUTES = 30;
let starActive = 0;  // when the learner last typed, clicked or scrolled
let starWait = 0;    // the one waiting check (never two at once)

function askStarSoon(ms) { clearTimeout(starWait); starWait = setTimeout(maybeAskStar, ms); }

function initStar() {
  const note = $('#starNote');
  if (!note) return;
  const seen = () => { starActive = Date.now(); };
  ['pointerdown', 'keydown', 'wheel'].forEach((t) => addEventListener(t, seen, { passive: true, capture: true }));
  setInterval(() => {
    if (store.get('starAsked', false) || document.visibilityState !== 'visible' || Date.now() - starActive > 60000) return;
    store.set('useMinutes', store.get('useMinutes', 0) + 1);
  }, 60000);
  $('#starNo').addEventListener('click', () => note.close());
  $('#starYes').addEventListener('click', async () => {
    note.close();
    let opened = true;
    const api = desk.api || (window.pywebview && window.pywebview.api);
    if (api && api.open_star) opened = !!(await api.open_star());
    else window.open(STAR_URL, '_blank', 'noopener');
    toast(opened ? 'Thiran\'s page is open in your browser. Thank you!' : `Could not open the browser. Thiran's page: ${STAR_URL}`);
  });
}

function maybeAskStar() {
  const note = $('#starNote');
  // Not while Thiran answers or the window is hidden (the next finished answer asks again), and not while the learner
  // is typing: then it waits until they pause, so no keystroke is lost.
  if (!note || state.busy || $('#app').hidden || document.visibilityState !== 'visible' || store.get('starAsked', false)) return;
  if (store.get('useMinutes', 0) < STAR_MINUTES || document.querySelector('dialog[open]')) return;
  if (Date.now() - starActive < 5000 || $('#input').value.trim()) { askStarSoon(5000); return; }
  store.set('starAsked', true);  // before it opens: once, even if Thiran closes while it shows
  note.showModal();
}

function deskReady() {
  const api = window.pywebview && window.pywebview.api;
  if (desk.api || !api || !api.drag) return;
  desk.api = api;
  document.body.classList.add('desk');
  $('#winBtns').hidden = false;
  $('#grips').hidden = false;
  document.querySelectorAll('.desk-only').forEach((el) => { el.hidden = false; });
  deskState();
}

async function deskState() {
  const max = !!(await desk.api.is_maximized());
  document.body.classList.toggle('maxed', max);
  $('#winMax').setAttribute('aria-label', max ? 'Restore' : 'Maximise');
  $('#winMax').title = max ? 'Restore' : 'Maximise';
  $('#winMax').innerHTML = `<svg aria-hidden="true"><use href="#w-${max ? 'restore' : 'max'}"/></svg>`;
}

async function deskToggleMax() {
  await desk.api.toggle_max();
  deskState();
}

function wireWindow() {
  window.addEventListener('pywebviewready', deskReady);
  deskReady();
  $('#winMin').addEventListener('click', () => desk.api && desk.api.minimize());
  $('#winMax').addEventListener('click', () => desk.api && deskToggleMax());
  $('#winClose').addEventListener('click', () => desk.api && desk.api.close());
  // Moving: the window follows once the mouse has moved a little, so a double-click still reaches the bar.
  const empty = (t) => !t.closest('button, a, input, select, textarea, .mbar-pop, .area-menu, .where, .mchip');
  let press = null;
  $('#mbar').addEventListener('mousedown', (e) => { press = desk.api && e.button === 0 && empty(e.target) ? [e.screenX, e.screenY] : null; });
  $('#mbar').addEventListener('mousemove', (e) => {
    if (press && (e.buttons & 1) && Math.hypot(e.screenX - press[0], e.screenY - press[1]) > 3) {
      press = null;
      desk.api.drag();
    }
  });
  window.addEventListener('mouseup', () => { press = null; });
  $('#mbar').addEventListener('dblclick', (e) => { if (desk.api && empty(e.target)) deskToggleMax(); });
  $('#grips').addEventListener('mousedown', (e) => {
    const edge = e.target.dataset.edge;
    if (desk.api && edge && e.button === 0) { e.preventDefault(); desk.api.resize(edge); }
  });
  let soon = 0;  // Windows keys (Win+Up) and snapping change the size too
  window.addEventListener('resize', () => { clearTimeout(soon); soon = setTimeout(() => desk.api && deskState(), 200); });
}

// ---------------------------------------------------------------- dropdowns
// Every <select> gets Thiran's own dropdown (owner's choice, after the pasted shadcn select; step15-dropdowns.html): a button with an icon
// and the current choice, and a list that opens with a soft zoom, a check at the chosen item. The real <select>
// stays underneath, so its value, saving and "change" events work exactly as before.

const MSEL_ICONS = { setupSelect: 'i-breadboard', boardSelect: 'i-chip', practiceHours: 'i-clock', nightAfter: 'i-moon' };
const valueSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');

function makerSelect(select) {
  if (select.dataset.msel) return;
  select.dataset.msel = '1';
  const wrap = document.createElement('div');
  wrap.className = 'msel';
  select.before(wrap);
  wrap.append(select);
  select.classList.add('msel-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  const icon = MSEL_ICONS[select.id];
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'msel-trigger';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = (icon ? `<svg class="msel-icon" aria-hidden="true"><use href="#${icon}"/></svg>` : '') +
    '<span class="msel-value"></span><svg class="msel-chev" aria-hidden="true"><use href="#i-down"/></svg>';
  const list = document.createElement('div');
  list.className = 'msel-list';
  list.setAttribute('role', 'listbox');
  list.tabIndex = -1;
  list.hidden = true;
  wrap.append(btn, list);
  const name = select.getAttribute('aria-label') || select.closest('.set-row, .night-row')?.querySelector('.set-name, span')?.textContent || '';
  let active = -1;

  const paint = () => {
    const opt = select.options[select.selectedIndex];
    btn.querySelector('.msel-value').textContent = opt ? opt.textContent : '';
    btn.setAttribute('aria-label', `${name}: ${opt ? opt.textContent : 'none'}`);
    btn.disabled = select.disabled;
  };
  const items = () => [...list.querySelectorAll('[role="option"]')];
  const mark = (i) => {
    active = Math.max(0, Math.min(i, select.options.length - 1));
    items().forEach((el, k) => el.classList.toggle('active', k === active));
    const el = items()[active];
    if (el) { list.setAttribute('aria-activedescendant', el.id); el.scrollIntoView({ block: 'nearest' }); }
  };
  const open = () => {
    if (select.disabled || !select.options.length) return;
    list.innerHTML = [...select.options].map((o, k) => `<div role="option" id="${select.id || 'msel'}-o${k}" data-i="${k}" ` +
      `aria-selected="${k === select.selectedIndex}" class="${o.disabled ? 'off' : ''}"><svg class="msel-check" aria-hidden="true"><use href="#i-tick"/></svg>` +
      `<span>${esc(o.textContent)}</span></div>`).join('');
    list.hidden = false;
    const r = btn.getBoundingClientRect();
    wrap.classList.toggle('up', window.innerHeight - r.bottom < Math.min(320, list.scrollHeight + 16) && r.top > window.innerHeight - r.bottom);
    btn.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => wrap.classList.add('open'));
    mark(select.selectedIndex);
    list.focus({ preventScroll: true });
  };
  const close = (focusButton) => {
    wrap.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    list.hidden = true;
    if (focusButton) btn.focus({ preventScroll: true });
  };
  const choose = (i) => {
    const o = select.options[i];
    if (!o || o.disabled) return;
    const changed = select.selectedIndex !== i;
    select.selectedIndex = i;
    paint();
    close(true);
    if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
  };

  btn.addEventListener('click', (e) => { e.preventDefault(); if (list.hidden) open(); else close(true); });
  btn.addEventListener('keydown', (e) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); }
  });
  // preventDefault: inside a <label>, a click would also go on to the hidden <select> and take the focus away.
  list.addEventListener('click', (e) => { e.preventDefault(); const el = e.target.closest('[role="option"]'); if (el) choose(Number(el.dataset.i)); });
  list.addEventListener('mousemove', (e) => { const el = e.target.closest('[role="option"]'); if (el && Number(el.dataset.i) !== active) mark(Number(el.dataset.i)); });
  list.addEventListener('keydown', (e) => {
    e.stopPropagation();  // Esc here closes the list, not the page
    if (e.key === 'ArrowDown') { e.preventDefault(); mark(active + 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); mark(active - 1); } else if (e.key === 'Home') { e.preventDefault(); mark(0); } else if (e.key === 'End') { e.preventDefault(); mark(select.options.length - 1); } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(active); } else if (e.key === 'Escape') { e.preventDefault(); close(true); } else if (e.key === 'Tab') { close(false); } else if (e.key.length === 1) {
      const k = [...select.options].findIndex((o, n) => n > active && o.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase()));
      const first = [...select.options].findIndex((o) => o.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase()));
      if (k >= 0 || first >= 0) mark(k >= 0 ? k : first);
    }
  });
  wrap.closeList = close;
  // The app sets values and refills options in code: follow both.
  Object.defineProperty(select, 'value', { get() { return valueSetter.get.call(this); }, set(v) { valueSetter.set.call(this, v); paint(); } });
  new MutationObserver(paint).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  paint();
}

// A click anywhere else closes an open list (one listener for all, as lists come and go with the night shift box).
document.addEventListener('pointerdown', (e) => {
  document.querySelectorAll('.msel.open').forEach((w) => { if (!w.contains(e.target)) w.closeList(false); });
});

function enhanceSelects(root) {
  if (root.matches('select')) makerSelect(root);
  root.querySelectorAll('select').forEach(makerSelect);
}

// ---------------------------------------------------------------- action buttons
// Owner's choice, after a pasted "interactive hover button" (design/previews/step16-buttons.html): a pill with a
// small dot; on hover the dot grows to fill it, the label slides out and comes back with an arrow. Main actions are
// filled, "no" and "stop" are red chalk. A watcher wraps these buttons wherever they are drawn, also later (rule
// cards, chat answers) and again when code changes their words; it also gives new dropdowns Thiran's own look.
const HOVER_BUTTONS = '#practiceNow, #rulesNow, #sendGithub, #sendSave, .lesson-actions .btn-ghost, .lab-go, .blank-check, .blank-show, .pic-open, ' +
  '[data-close], #lockForm .btn-primary, #bannerAction, .btn-small, #liveRaw, [data-copy]';  // all of them (owner, 2026-10-03)
// The smaller version, for buttons that sit in a row with other things (rule cards, the live log, the banner, chat).
const COMPACT_BUTTONS = '.btn-small, #liveRaw, #bannerAction, [data-copy]';

function hoverButton(btn) {
  if (btn.querySelector(':scope > .hb-text')) return;
  const label = btn.textContent.trim();
  btn.classList.add('hb');
  btn.classList.toggle('main', btn.matches('.approve, .lab-go, .blank-check, #lockForm .btn-primary'));
  btn.classList.toggle('no', btn.matches('.deny, .stop'));
  btn.classList.toggle('compact', btn.matches(COMPACT_BUTTONS));
  btn.innerHTML = `<span class="hb-text">${esc(label)}</span>` +
    `<span class="hb-hover" aria-hidden="true">${esc(label)}<svg><use href="#i-arrow"/></svg></span><span class="hb-dot" aria-hidden="true"></span>`;
}

function hoverButtons(root) {
  if (root.matches(HOVER_BUTTONS)) hoverButton(root);
  root.querySelectorAll(HOVER_BUTTONS).forEach(hoverButton);
}

new MutationObserver((changes) => changes.forEach((c) => {
  c.addedNodes.forEach((n) => { if (n.nodeType === 1) { hoverButtons(n); enhanceSelects(n); } });
  const btn = c.target.nodeType === 1 ? c.target.closest('.hb') : null;  // new words in a wrapped button
  if (btn && !btn.querySelector(':scope > .hb-text')) hoverButton(btn);
})).observe(document.body, { childList: true, subtree: true });
hoverButtons(document.body);
enhanceSelects(document.body);

init();
