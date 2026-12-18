/* Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md. */
// The menu of Thiran AI's icon by the clock (tray.html; desktop.py shows it). In its own file because Thiran's
// pages only run scripts from files (server.py: script-src 'self').
const EYE = '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>';
const EYE_OFF = '<path d="M2 12s3.6-7 10-7c2 0 3.8.7 5.2 1.6M22 12s-3.6 7-10 7c-2 0-3.8-.7-5.2-1.6"/><path d="M3 3l18 18"/>';
const COPY = '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>';
const CHECK = '<path d="M5 12.5l4.5 4.5L19 7.5"/>';
const ARROW = '<path d="M7 17L17 7M8 7h9v9"/>';
const POWER = '<path d="M12 3v9"/><path d="M6.4 6.4a8 8 0 1 0 11.2 0"/>';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const menu = document.getElementById('tmenu');
let api = null;
let rows = [];  // { el, rest }: each row and the words it goes back to when the menu closes

function row(html, svg, cls) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'row' + (cls ? ' ' + cls : '');
  el.setAttribute('role', 'menuitem');
  el.innerHTML = (cls === 'quit' ? '<span class="fill"></span>' : '') + `<span class="say">${html}</span><svg viewBox="0 0 24 24" aria-hidden="true">${svg}</svg>`;
  menu.append(el);
  rows.push({ el, rest: [html, svg] });
  return el;
}

// Swap a row's words: the old ones slide down and fade, the new ones drop in from above.
function say(el, html, svg) {
  const old = el.querySelector('.say:not(.gone)');
  const next = document.createElement('span');
  next.className = 'say wait';
  next.innerHTML = html;
  old.after(next);
  old.classList.add('gone');
  setTimeout(() => old.remove(), 250);
  requestAnimationFrame(() => requestAnimationFrame(() => next.classList.remove('wait')));
  if (svg) el.querySelector('svg').innerHTML = svg;
}

// Called when the menu closes (desktop.py), so it always opens fresh: the code hidden again, nothing half held.
function trayReset() {
  clearTimeout(holdTimer);
  for (const { el, rest } of rows) {
    el.classList.remove('shown', 'copied', 'holding');
    el.querySelectorAll('.say').forEach((s) => s.remove());
    const words = document.createElement('span');
    words.className = 'say';
    words.innerHTML = rest[0];
    el.querySelector('svg').before(words);
    el.querySelector('svg').innerHTML = rest[1];
  }
}

let holdTimer;
async function build() {
  const info = await api.info();  // { phones: [...], quit: "Quit Thiran AI" or "Close the window", title }

  const codeRow = row('Show the access code', EYE);
  codeRow.onclick = async () => {
    if (codeRow.classList.toggle('shown')) {
      const code = String(await api.code() || '').replace(/^(\d{3})(\d{3})$/, '$1 $2');  // read only now, when asked
      say(codeRow, code ? `Code <span class="code">${esc(code)}</span>` : 'No access code is set', EYE_OFF);
    } else {
      say(codeRow, 'Show the access code', EYE);
    }
  };

  for (const address of info.phones) {
    const words = `Phone <span class="addr">${esc(address.replace(/^https?:\/\//, ''))}</span>`;
    const el = row(words, COPY);
    let back;
    el.onclick = async () => {
      if (el.classList.contains('copied')) return;
      await api.copy(address);
      el.classList.add('copied');
      say(el, 'Copied to clipboard', CHECK);
      clearTimeout(back);
      back = setTimeout(() => { el.classList.remove('copied'); say(el, words, COPY); }, 1800);
    };
  }

  menu.append(document.createElement('hr'));
  row(`<b>Open ${esc(info.title)}</b>`, ARROW).onclick = () => api.open();
  menu.append(document.createElement('hr'));

  // Quit: hold for one second while the red bar fills; letting go early cancels.
  const quit = row(esc(info.quit), POWER, 'quit');
  const start = (e) => {
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    if (e.repeat || quit.classList.contains('holding')) return;
    quit.classList.add('holding');
    say(quit, 'Hold to ' + (info.quit.startsWith('Quit') ? 'quit' : 'close') + '…');
    holdTimer = setTimeout(() => { say(quit, info.quit.startsWith('Quit') ? 'Quitting ' + esc(info.title) : 'Closing'); api.quit(); }, 1000);
  };
  const stop = () => {
    if (!quit.classList.contains('holding') || quit.querySelector('.say:not(.gone)').textContent.match(/^(Quitting|Closing)/)) return;
    clearTimeout(holdTimer);
    quit.classList.remove('holding');
    say(quit, esc(info.quit));
  };
  quit.addEventListener('pointerdown', start);
  quit.addEventListener('keydown', start);
  ['pointerup', 'pointerleave', 'keyup'].forEach((t) => quit.addEventListener(t, stop));

  menu.hidden = false;
  api.fit(Math.ceil(menu.getBoundingClientRect().height));  // the window takes the menu's height
}

document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && api) api.hide(); });
// The desktop app's bridge may be ready before this script runs (then its "ready" signal has already gone by).
function start() {
  if (api || !(window.pywebview && window.pywebview.api && window.pywebview.api.info)) return;
  api = window.pywebview.api;
  build();
}
window.addEventListener('pywebviewready', start);
start();
