import { parseUrl, clean } from './wiki.js';

const $ = id => document.getElementById(id);
const PREFIX = 'wikihop-room-';
const COUNTDOWN = 6000, HEARTBEAT = 2000, DEAD_AFTER = 15000;
const store = {
  get(area, key) { try { return JSON.parse(area.getItem(key)); } catch { return null; } },
  set(area, key, value) { try { area.setItem(key, JSON.stringify(value)); } catch {} },
};
const randomCode = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const hops = p => Math.max(0, p.path.length - 1);
const plural = n => `${n} hop${n === 1 ? '' : 's'}`;
const el = (tag, text, cls) => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
const key = id => String(id).replace(/-+/g, '-');
const finished = p => p.ms != null || p.gaveUp;

const challenges = await (await fetch('challenges.json', { cache: 'no-cache' })).json();
let room = (new URLSearchParams(location.search).get('room') || '').toLowerCase().replace(/[^a-z0-9]/g, '');
let state = null;       // the room, owned by the host and copied to everyone
let isHost = false;
let startLocal = 0;     // when this round started, on this computer's clock
let peer, hostConn;     // hostConn: a guest's connection to the host
let lastHeard = 0;
const conns = new Map(); // host only: connection -> { pid, seen }

// Everything about this player. It is sent whole every time, so a lost message never matters.
const me = store.get(sessionStorage, 'me') || { pid: randomCode(12), name: '', ready: false, round: 0, path: [], ms: null, gaveUp: false };

/* ---------- networking ---------- */

function netMessage(text) { $('net').textContent = text; $('net').hidden = !text; }

function newPeer(id) {
  if (peer) peer.destroy();
  const p = peer = id ? new Peer(id) : new Peer();
  p.on('disconnected', () => setTimeout(() => { if (p === peer && !p.destroyed && p.disconnected) p.reconnect(); }, 2000));
  return p;
}

function host() {
  isHost = true;
  const p = newPeer(PREFIX + room);
  p.on('open', () => netMessage(''));
  p.on('connection', conn => {
    conns.set(conn, { pid: null, seen: Date.now() });
    conn.on('data', msg => { if (msg && Array.isArray(msg.played)) { guestPlayed.set(String(msg.pid), msg.played.slice(0, 5000).map(key)); changed(); } else if (msg && msg.pid) { conns.set(conn, { pid: String(msg.pid), seen: Date.now() }); merge(msg); } });
    conn.on('close', () => { conns.delete(conn); changed(); });
    conn.on('open', () => conn.send(snapshot()));
  });
  p.on('error', err => {
    if (p !== peer || err.type === 'peer-unavailable') return;
    netMessage('Trying to open the room…');
    if (p.destroyed) setTimeout(() => { if (p === peer) host(); }, 2500);
  });
}

function join() {
  netMessage('Connecting to the room…');
  lastHeard = Date.now();
  const p = newPeer();
  p.on('open', () => {
    if (hostConn && hostConn.open && hostConn.provider === p) return;
    const conn = hostConn = p.connect(PREFIX + room, { reliable: true });
    conn.on('open', () => { conn.send({ pid: me.pid, played: myPlayed() }); sync(); });
    conn.on('data', msg => { if (conn !== hostConn) return; lastHeard = Date.now(); netMessage(''); receive(msg); });
  });
  p.on('error', err => {
    if (p === peer) netMessage(err.type === 'peer-unavailable' ? 'Room not found yet. Is the host’s page open? Trying again…' : 'Connection problem. Trying again…');
  });
}

const snapshot = () => ({ ...state, elapsed: Date.now() - state.startAt });

function sync() {
  store.set(sessionStorage, 'me', me);
  if (isHost) merge(me);
  else if (hostConn && hostConn.open) hostConn.send(me);
}

setInterval(() => {
  if (!state && !hostConn && !peer) return;
  if (!isHost && Date.now() - lastHeard > 9000) join();
  else sync();
}, HEARTBEAT);

/* ---------- host: rules ---------- */

function merge(m) {
  const id = String(m.pid).slice(0, 20);
  if (!Object.hasOwn(state.players, id)) {
    if (Object.keys(state.players).length >= 8) return;
    state.players[id] = { wins: 0, path: [], ms: null, gaveUp: false, ready: false };
  }
  const p = state.players[id];
  p.name = String(m.name || 'Player').slice(0, 20);
  if (m.round === state.round) {
    p.ready = !!m.ready;
    if (state.phase === 'play') {
      p.path = Array.isArray(m.path) ? m.path.slice(0, 500).map(t => String(t).slice(0, 300)) : [];
      p.ms = Number.isFinite(m.ms) ? m.ms : null;
      p.gaveUp = !!m.gaveUp;
    }
  }
  changed();
}

// Pairs anyone in the room has played before, in this room or an earlier one.
const myPlayed = () => (store.get(localStorage, 'played') || []).map(key);
const guestPlayed = new Map(); // host only: player -> pairs they have played
function wasPlayed() {
  const all = new Set([...myPlayed(), ...[...guestPlayed.values()].flat()]);
  return c => all.has(key(c.id));
}

// The challenges the next round may pick from. Repeats only when nothing new is left.
// state.hops: a fixed length, 0 for any, or -1 to get harder each round.
const RAMP = [1, 1, 2, 2, 2, 3, 3, 3, 4];
function pool() {
  const played = wasPlayed();
  const match = challenges.filter(c => (!state.theme || c.theme === state.theme) && (state.hops <= 0 || c.hops === state.hops));
  const fresh = match.filter(c => !played(c));
  let options = fresh;
  if (!fresh.length) {
    const mine = myPlayed(), age = c => mine.indexOf(key(c.id));
    options = match.sort((a, b) => age(a) - age(b)).slice(0, 1); // longest ago
  } else if (state.hops < 0) {
    const goal = RAMP[Math.min(state.round, RAMP.length - 1)];
    const level = fresh.map(c => c.hops).sort((a, b) => Math.abs(a - goal) - Math.abs(b - goal) || b - a)[0];
    options = fresh.filter(c => c.hops === level);
  }
  return { options, fresh: fresh.length, total: match.length };
}

let lastSent = '', lastSentAt = 0;
function changed() {
  if (!isHost) return;
  const live = new Set([me.pid]);
  for (const c of conns.values()) if (c.pid && Date.now() - c.seen < DEAD_AFTER) live.add(c.pid);
  for (const [id, p] of Object.entries(state.players)) {
    p.online = live.has(id);
    if (!p.online && state.phase === 'lobby') p.ready = false;
  }
  const online = Object.values(state.players).filter(p => p.online);
  if (state.phase === 'lobby') { const { fresh, total } = pool(); Object.assign(state, { fresh, total }); }
  if (state.phase === 'lobby' && online.length && online.every(p => p.ready) && state.total) startRound();
  if (state.phase === 'play') {
    const now = Date.now() - state.startAt, all = Object.values(state.players);
    const times = all.filter(p => p.ms != null).map(p => p.ms);
    state.deadline = times.length && state.grace ? Math.min(...times) + state.grace * 1000 : null;
    if (all.every(finished) || (state.deadline && now > state.deadline)) endRound();
  }
  const text = JSON.stringify(state);
  if (text !== lastSent || Date.now() - lastSentAt > HEARTBEAT) {
    lastSent = text; lastSentAt = Date.now();
    store.set(sessionStorage, 'host', { room, state });
    for (const conn of conns.keys()) if (conn.open) conn.send(snapshot());
    receive(snapshot());
  }
}

function startRound() {
  const { options } = pool();
  const pick = options[Math.floor(Math.random() * options.length)];
  for (const [id, p] of Object.entries(state.players)) {
    if (p.online) Object.assign(p, { path: [], ms: null, gaveUp: false, ready: false });
    else delete state.players[id];
  }
  Object.assign(state, { challenge: pick, phase: 'play', round: state.round + 1, startAt: Date.now() + COUNTDOWN, deadline: null });
}

function endRound() {
  state.phase = 'results';
  const best = Object.values(state.players).filter(p => p.ms != null).sort((a, b) => a.ms - b.ms)[0];
  if (best) best.wins++;
}

/* ---------- everyone: follow the room ---------- */

function receive(s) {
  const est = Date.now() - s.elapsed; // the message with the least delay gives the best estimate
  const sameRound = state && !isHost && state.round === s.round && state.phase === s.phase;
  startLocal = sameRound ? Math.min(startLocal, est) : est;
  if (!isHost) state = s;
  if (s.phase === 'play' && me.round !== s.round) {
    Object.assign(me, { round: s.round, ready: false, path: [], ms: null, gaveUp: false });
    shownTitle = null;
    const id = key(s.challenge.id);
    store.set(localStorage, 'played', [...myPlayed().filter(x => x !== id), id]);
    sync();
  } else if (s.phase === 'lobby' && me.round !== s.round) {
    Object.assign(me, { round: s.round, ready: false });
  }
  render();
}

/* ---------- articles ---------- */

let shownTitle = null, loading = false, prefetched = null;

async function getArticle(title) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(parseUrl(title));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data.error) throw Object.assign(new Error(data.error.info), { fatal: true });
      return data.parse;
    } catch (err) {
      if (err.fatal || attempt === 2) throw err;
      await new Promise(r => setTimeout(r, 700 * (attempt + 1)));
    }
  }
}

function showArticle(page, hash) {
  const doc = new DOMParser().parseFromString(page.text, 'text/html');
  $('title').textContent = page.title;
  $('body').replaceChildren(...clean(doc.body).childNodes);
  $('source').href = 'https://en.wikipedia.org/wiki/' + encodeURIComponent(page.title.replace(/ /g, '_'));
  shownTitle = page.title;
  scrollTo(0, 0);
  if (hash) scrollToSection(hash);
}

function scrollToSection(hash) {
  let id = hash; try { id = decodeURIComponent(hash); } catch {}
  const target = $('body').querySelector('#' + CSS.escape(id));
  if (target) scrollTo(0, target.getBoundingClientRect().top + scrollY - $('bar').offsetHeight - 10);
}

// kind: 'start' (first page), 'hop' (clicked a link) or 'reload' (page refreshed mid-round)
async function open(title, kind, hash) {
  if (loading) return;
  loading = true;
  const round = me.round, at = Date.now() - startLocal;
  $('article').classList.add('loading');
  $('notice').textContent = '';
  try {
    const page = await (kind === 'start' && prefetched?.title === title ? prefetched.page : getArticle(title));
    if (me.round !== round || state.phase !== 'play') return;
    if (kind === 'hop' && page.title === shownTitle) { if (hash) scrollToSection(hash); return; }
    showArticle(page, hash);
    if (kind !== 'reload' && !finished(me)) {
      me.path.push(page.title);
      if (page.title === state.challenge.end) me.ms = at; // the click counts, not the loading
    }
    sync();
  } catch {
    prefetched = null;
    $('notice').textContent = `Could not open “${title}”. ${kind === 'hop' ? 'Try again or pick another link.' : 'Trying again…'}`;
    if (kind !== 'hop') setTimeout(render, 2000);
  } finally {
    loading = false;
    $('article').classList.remove('loading');
    render();
  }
}

$('body').addEventListener('click', e => {
  const a = e.target.closest('a');
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute('href') || '';
  if (href.startsWith('#')) return scrollToSection(href.slice(1));
  if (a.dataset.title && !finished(me)) open(a.dataset.title, 'hop', a.dataset.hash);
});
// Middle click would open a dead link in a new tab.
$('body').addEventListener('auxclick', e => { if (e.target.closest('a')) e.preventDefault(); });

// Going back retraces the trail, and pressing it again goes further back.
function goBack() {
  if (loading || finished(me)) return;
  const trail = [];
  for (const t of me.path) trail.length > 1 && trail.at(-2) === t ? trail.pop() : trail.push(t);
  if (trail.length > 1) open(trail.at(-2), 'hop');
}
$('back').onclick = goBack;
addEventListener('popstate', () => { if (state?.phase === 'play') { history.pushState(1, ''); goBack(); } });

/* ---------- screens ---------- */

function screen(id) {
  for (const s of ['home', 'lobby', 'countdown', 'play', 'results']) $(s).hidden = s !== id;
}

function statusOf(p) {
  if (p.ms != null) return `finished in ${clock(p.ms)}, ${plural(hops(p))}`;
  if (p.gaveUp) return `gave up after ${plural(hops(p))}`;
  return plural(hops(p)) + (state.show && p.path.length ? `, on “${p.path.at(-1)}”` : '') + (p.online ? '' : ' (disconnected)');
}

function render() {
  if (!state) return;
  const players = Object.entries(state.players);
  const elapsed = Date.now() - startLocal;

  if (state.phase === 'lobby') {
    screen('lobby');
    $('lobbyPlayers').replaceChildren(...players.map(([id, p]) => {
      const li = el('li', p.name + (id === me.pid ? ' (you)' : ''));
      li.append(el('span', (p.wins ? `${p.wins} won · ` : '') + (!p.online ? 'disconnected' : p.ready ? 'ready ✓' : 'not ready'), 'muted'));
      return li;
    }));
    $('settings').disabled = !isHost;
    for (const key of ['theme', 'hops', 'grace']) if ($(key).value !== String(state[key])) $(key).value = state[key];
    $('show').checked = state.show;
    const n = state.total, fresh = state.fresh;
    $('pool').textContent = !n ? 'No challenge matches. Pick another theme or length.'
      : fresh ? `${fresh} new challenge${fresh === 1 ? '' : 's'} left here. The pages stay secret until everyone is ready.`
      : 'You have played all of these. The next one is the one you played longest ago.';
    const alone = players.filter(([, p]) => p.online).length < 2;
    $('ready').disabled = !n;
    $('ready').textContent = me.ready ? 'Not ready after all' : alone ? 'Practice alone' : 'I’m ready';
  } else if (state.phase === 'play') {
    const c = state.challenge;
    if (elapsed < 0) {
      screen('countdown');
      $('cdStart').textContent = c.start; $('cdEnd').textContent = c.end; $('cdAbout').textContent = c.about;
      $('cdNum').textContent = Math.ceil(-elapsed / 1000);
      if (prefetched?.title !== c.start) { prefetched = { title: c.start, page: getArticle(c.start) }; prefetched.page.catch(() => {}); }
      return;
    }
    if ($('play').hidden) { screen('play'); if (!history.state) history.pushState(1, ''); }
    $('goal').textContent = c.end; $('about').textContent = c.about;
    $('timer').textContent = clock(me.ms ?? elapsed);
    $('count').textContent = plural(hops(me));
    $('back').disabled = me.path.length < 2 || finished(me);
    $('giveup').hidden = finished(me);
    $('endRound').hidden = !isHost || !finished(me);
    $('rivals').replaceChildren(...players.filter(([id]) => id !== me.pid).map(([, p]) => el('li', `${p.name}: ${statusOf(p)}`)));
    const left = state.deadline ? ` ${clock(state.deadline - elapsed)} left.` : '';
    if (me.ms != null) $('notice').textContent = `You made it in ${clock(me.ms)}! Waiting for the others.${left}`;
    else if (me.gaveUp) $('notice').textContent = `You gave up. Waiting for the others.${left}`;
    else if (state.deadline) $('notice').textContent = `Someone got there first!${left}`;
    if (!shownTitle && !loading) me.path.length ? open(me.path.at(-1), 'reload') : open(c.start, 'start');
  } else {
    screen('results');
    const c = state.challenge;
    const ranked = players.sort(([, a], [, b]) => (a.ms ?? Infinity) - (b.ms ?? Infinity) || 0);
    const top = ranked[0]?.[1];
    $('resTitle').textContent = top?.ms != null ? `${top.name} wins` : 'Nobody made it';
    $('resChallenge').textContent = `${c.start} → ${c.end}`;
    $('resPlayers').replaceChildren(...ranked.map(([, p]) => {
      const li = el('li', '');
      li.append(el('strong', p.name), ` ${p.ms != null || p.gaveUp ? statusOf(p) : `ran out of time after ${plural(hops(p))}`} · ${p.wins} won`, el('div', p.path.join(' → '), 'trail muted'));
      return li;
    }));
    $('resBest').textContent = `Shortest route I know (${plural(c.hops)}): ${c.route.join(' → ')}`;
    $('next').hidden = !isHost; $('waitHost').hidden = isHost;
  }
}
setInterval(() => { if (isHost && state) changed(); if (state?.phase === 'play') render(); }, 250);

/* ---------- controls ---------- */

for (const t of ['', ...new Set(challenges.map(c => c.theme))]) $('theme').add(new Option(t || 'Any theme', t));
for (const n of [-1, 0, ...[...new Set(challenges.map(c => c.hops))].sort()]) $('hops').add(new Option(n < 0 ? 'Gets harder each round' : n ? plural(n) : 'Any length', n));

$('settings').onchange = () => {
  if (!isHost) return;
  Object.assign(state, { theme: $('theme').value, hops: +$('hops').value, grace: +$('grace').value, show: $('show').checked });
  changed();
};
$('ready').onclick = () => { me.ready = !me.ready; sync(); render(); };
$('giveup').onclick = () => { if (confirm('Give up this round?')) { me.gaveUp = true; sync(); render(); } };
$('endRound').onclick = () => { if (state.phase === 'play') { endRound(); changed(); } };
$('next').onclick = () => { state.phase = 'lobby'; changed(); };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('link').value); $('copy').textContent = 'Copied'; } catch { $('link').select(); }
  setTimeout(() => { $('copy').textContent = 'Copy invite link'; }, 1500);
};

function enter() {
  const url = `${location.origin}${location.pathname}?room=${room}`;
  history.replaceState(null, '', url);
  $('roomCode').textContent = room; $('link').value = url;
  store.set(localStorage, 'name', me.name);
  const saved = store.get(sessionStorage, 'host');
  if (saved?.room === room) { state = saved.state; host(); sync(); }
  else join();
}
function create() {
  room = randomCode(5);
  state = { phase: 'lobby', round: 0, startAt: 0, theme: '', hops: -1, grace: 180, show: true, players: {}, challenge: null, deadline: null };
  Object.assign(me, { round: 0, ready: false, path: [], ms: null, gaveUp: false });
  store.set(sessionStorage, 'host', { room, state });
  enter();
}
$('homeForm').onsubmit = e => {
  e.preventDefault();
  me.name = $('name').value.trim();
  if (!me.name) return;
  if (room) { me.round = -1; $('home').hidden = true; enter(); } else create();
};
$('joinForm').onsubmit = e => {
  e.preventDefault();
  room = $('code').value.toLowerCase().replace(/[^a-z0-9]/g, '');
  $('homeForm').requestSubmit();
  if (!me.name) room = '';
};

$('name').value = me.name || store.get(localStorage, 'name') || '';
if (room) { $('enter').textContent = `Join room ${room}`; $('joinForm').hidden = true; }
// After a refresh, go straight back into the same room.
if (room && me.name) enter(); else $('home').hidden = false;
