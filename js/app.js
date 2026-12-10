import * as L from './logic.js';
import { PRESETS, CATEGORIES } from './ingredients.js';
import { getBackend } from './backend.js';
import { PRESET_PHOTOS } from './photos.js';
import { resizeToDataUrl, isPhoto } from './image.js';

const qs = new URLSearchParams(location.search);
const pid = qs.get('pid') || localStorage.getItem('nabe:pid') || (() => {
  const id = crypto.randomUUID(); localStorage.setItem('nabe:pid', id); return id;
})();
const EMOJIS = ['🍲', '🍫', '🍓', '🍌', '🍕', '🍙', '🧁', '🍰', '🥩', '🦑', '🐙', '🌶️', '🧄', '🥜', '🍬', '🍮', '❓'];
const COLORS = ['#a4532b', '#4f7a3a', '#3a5f7a', '#8a4a8f', '#b8862a', '#b8322a', '#2f7a74', '#5a4636'];

let backend, code = null, room = null, unsub = null, unsubPhotos = null, photos = {};
const ui = {
  name: localStorage.getItem('nabe:name') || '', codeInput: '', newIng: '', newEmoji: '🍲', newCat: 'sonota',
  potName: '', newPhoto: null, busy: false, selected: null, lastRevealKey: undefined, lastResultKey: undefined, resolving: '', error: '', deadlineTimer: 0,
};

const $app = document.getElementById('app');
const $overlay = document.getElementById('overlay');
const $toast = document.getElementById('toast');

// ---------- DOM ヘルパー（他人の入力は必ず textContent で入れる） ----------
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) { const t = k.slice(2); el['_on' + t] = v; el.addEventListener(t, (e) => el['_on' + t](e)); }
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const ing = (iid) => (room && room.ingredients[iid]) || { name: '？', emoji: '❓' };
const pname = (id) => (room && room.players[id] ? room.players[id].name : '？');
function avatar(id) {
  const order = Object.keys(room.players).sort((a, b) => room.players[a].joinedAt - room.players[b].joinedAt);
  return h('span', { class: 'avatar', style: `background:${COLORS[order.indexOf(id) % COLORS.length]}`, text: pname(id).slice(0, 1) });
}
// 具材の見た目：定番は Commons の写真、オリジナルはアップロード写真、なければ絵文字
function photoSrc(iid) {
  const i = room && room.ingredients[iid];
  if (!i) return null;
  if (!i.by && PRESET_PHOTOS[i.name]) return PRESET_PHOTOS[i.name].src;
  return isPhoto(photos[iid]) ? photos[iid] : null;
}
function pic(iid, cls = 'e') {
  const src = photoSrc(iid);
  return src ? h('img', { class: cls + ' ph', src, alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: cls, text: ing(iid).emoji });
}
function chip(iid) { return h('span', { class: 'chip' }, pic(iid, 'ce'), ing(iid).name); }
function toast(msg) {
  $toast.textContent = msg; $toast.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => ($toast.hidden = true), 2200);
}
function textInput(key, props = {}) {
  return h('input', { type: 'text', value: ui[key], 'data-keep': key, oninput: (e) => { ui[key] = e.target.value; if (props.live) render(); }, ...props, live: null });
}
function inviteUrl() {
  const p = new URLSearchParams(location.search); p.delete('pid');
  const q = p.toString();
  return location.origin + location.pathname + (q ? '?' + q : '') + '#' + code;
}

// ---------- 書き込み ----------
async function act(fn) {
  try { return await backend.transact(code, (r) => (r ? fn(r) : null)); }
  catch (e) { console.error(e); toast('通信に失敗しました。もう一度お試しください'); }
}

async function createRoom() {
  const name = ui.name.trim();
  if (!name) { ui.error = 'ニックネームを入れてください'; return render(); }
  localStorage.setItem('nabe:name', name);
  for (let i = 0; i < 8; i++) {
    const c = L.genRoomCode();
    const made = L.newRoom(c, pid, name, PRESETS);
    try {
      const res = await backend.transact(c, (r) => (r ? undefined : made));
      if (res && res.hostId === pid && res.createdAt === made.createdAt) { location.hash = c; return; }
    } catch (e) { console.error(e); ui.error = '部屋を作れませんでした。通信状態を確認してください'; return render(); }
  }
  ui.error = '部屋を作れませんでした'; render();
}

async function joinCurrent() {
  const name = ui.name.trim();
  if (!name) { ui.error = 'ニックネームを入れてください'; return render(); }
  localStorage.setItem('nabe:name', name);
  ui.error = '';
  const r = await act((r) => L.joinRoom(r, pid, name));
  if (r && !r.players[pid]) toast(r.phase === 'lobby' ? '満員のため参加できません' : '進行中のため参加できません');
}

// ---------- ルーティング ----------
function route() {
  const c = location.hash.slice(1).toUpperCase();
  if (unsub) { unsub(); unsub = null; }
  if (unsubPhotos) { unsubPhotos(); unsubPhotos = null; }
  photos = {}; ui.newPhoto = null;
  room = null; ui.lastRevealKey = undefined; ui.lastResultKey = undefined; ui.selected = null; ui.error = ''; closeOverlay();
  if (/^[A-HJ-NP-Z2-9]{4}$/.test(c)) {
    code = c; render();
    unsub = backend.subscribe(code, onRoom);
    unsubPhotos = backend.subscribePhotos(code, (m) => { photos = m || {}; if (room) render(); });
  } else { code = null; render(); }
}

function onRoom(r) {
  room = r;
  if (r) {
    // 公開演出：最初の読み込みでは過去の公開は見せない
    const d = r.draft;
    const rk = d && d.reveal ? d.reveal.key : null;
    const tk = d && d.result ? d.result.key : null;
    if (r.phase === 'lobby') { ui.lastRevealKey = null; ui.lastResultKey = null; ui.potName = ''; }
    else if (ui.lastRevealKey === undefined) { ui.lastRevealKey = rk; ui.lastResultKey = tk; }
    else {
      if (tk && tk !== ui.lastResultKey) { ui.lastResultKey = tk; showLotteryResult(r); }
      else if (rk && rk !== ui.lastRevealKey) { ui.lastRevealKey = rk; showReveal(r); }
      if (rk) ui.lastRevealKey = rk;
    }
    if (r.phase !== 'draft' || (ui.selected && r.draft.owned[ui.selected])) ui.selected = null;
    // 全員そろったら、どの端末でも進行を試みる（トランザクションで1回だけ反映）
    if (r.phase === 'draft') {
      if (d.stage === 'pick' && L.readyToResolve(r)) advance('pick');
      else if (d.stage === 'lottery' && L.lotteryReady(r)) advance('lottery');
    }
    scheduleDeadline();
  }
  render();
}

function advance(stage) {
  const key = L.resolveKey(room);
  const tag = stage + ':' + key;
  if (ui.resolving === tag) return;
  ui.resolving = tag;
  act((x) => (stage === 'pick' ? L.applyResolution(x, key, backend.now()) : L.applyLottery(x, key, backend.now())))
    .then((res) => { if (!res || L.resolveKey(res) === key && res.draft && res.draft.stage === stage) ui.resolving = ''; });
}

// 締め切りの瞬間に、時間切れの人の分をおまかせで確定させる
function scheduleDeadline() {
  clearTimeout(ui.deadlineTimer);
  const d = room && room.phase === 'draft' ? room.draft : null;
  if (!d || !(d.deadline > 0)) return;
  const stage = d.stage;
  const wait = Math.max(0, d.deadline - backend.now()) + 300;
  ui.deadlineTimer = setTimeout(() => {
    if (room && room.phase === 'draft' && room.draft.stage === stage && L.isOverdue(room, backend.now())) { ui.resolving = ''; advance(stage); }
  }, Math.min(wait, 2 ** 31 - 1));
}

// 残り時間の表示（演出中は制限時間いっぱいで止めて見せる）
function remainSec(d) {
  const cap = d.stage === 'lottery' ? L.LOTTERY_LIMIT : room.settings.timeLimit;
  return Math.max(0, Math.min(cap, Math.ceil((d.deadline - backend.now()) / 1000)));
}
function timerEl() {
  const d = room.draft;
  if (!(d.deadline > 0)) return null;
  const sec = remainSec(d);
  return h('span', { class: 'timer' + (sec <= 10 ? ' hurry' : ''), 'data-timer': '1', role: 'timer', 'aria-label': '残り時間' }, '⏱ ', h('b', { text: sec }), '秒');
}
setInterval(() => {
  if (!room || room.phase !== 'draft' || !(room.draft.deadline > 0)) return;
  const sec = remainSec(room.draft);
  for (const el of document.querySelectorAll('[data-timer]')) {
    const b = el.querySelector('b'); if (b && b.textContent !== String(sec)) b.textContent = sec;
    el.classList.toggle('hurry', sec <= 10);
  }
}, 250);

// ---------- 描画 ----------
function render() {
  const active = document.activeElement;
  const keep = active && active.dataset ? active.dataset.keep : null;
  const sel = keep && active.selectionStart != null ? [active.selectionStart, active.selectionEnd] : null;
  morphChildren($app, [view()].flat(Infinity).filter((n) => n != null && n !== false));
  if (keep) {
    const el = $app.querySelector(`[data-keep="${keep}"]`);
    if (el) { el.focus(); if (sel) try { el.setSelectionRange(...sel); } catch { /* noop */ } }
  }
}

// 画面全体を作り直さず、差分だけを既存の DOM に反映する（更新の瞬間のタップが空振りしないように）
function morphChildren(parent, kids) {
  const nodes = kids.map((k) => (k instanceof Node ? k : document.createTextNode(String(k))));
  nodes.forEach((nu, i) => {
    const old = parent.childNodes[i];
    if (!old) parent.appendChild(nu); else morph(old, nu);
  });
  while (parent.childNodes.length > nodes.length) parent.lastChild.remove();
}
function morph(old, nu) {
  if (old.nodeType !== nu.nodeType || old.nodeName !== nu.nodeName || (old.type && old.type !== nu.type)) { old.replaceWith(nu); return; }
  if (old.nodeType === Node.TEXT_NODE) { if (old.nodeValue !== nu.nodeValue) old.nodeValue = nu.nodeValue; return; }
  if (old.nodeType !== Node.ELEMENT_NODE) { old.replaceWith(nu); return; }
  for (const a of [...old.attributes]) {
    if (!nu.hasAttribute(a.name) && !(a.name === 'open' && old.nodeName === 'DETAILS')) old.removeAttribute(a.name);
  }
  for (const a of nu.attributes) if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
  for (const k of Object.keys(old)) if (k.startsWith('_on') && !nu[k]) old[k] = () => {};
  for (const k of Object.keys(nu)) if (k.startsWith('_on')) {
    if (!old[k]) old.addEventListener(k.slice(3), (e) => old[k](e));
    old[k] = nu[k];
  }
  if (old.nodeName === 'INPUT' && old.type !== 'file' && old !== document.activeElement && old.value !== nu.value) old.value = nu.value;
  if ('disabled' in old) old.disabled = nu.disabled;
  if (old.nodeName === 'INPUT' && old.type === 'checkbox') old.checked = nu.hasAttribute('checked');
  morphChildren(old, [...nu.childNodes]);
  if (old.nodeName === 'SELECT') old.value = nu.value;
}

function view() {
  if (!code) return topView();
  if (room === null) return [bar('部屋が見つかりません'), h('div', { class: 'card stack' },
    h('p', { text: `部屋「${code}」は見つかりませんでした。コードを確認してください。` }),
    h('button', { class: 'primary wide', onclick: () => (location.hash = '') }, 'トップへ'))];
  const me = room.players[pid];
  if (!me) return room.phase === 'lobby' ? lobbyView(null) : closedView();
  switch (room.phase) {
    case 'lobby': return lobbyView(me);
    case 'draft': return draftView(me);
    case 'naming': return namingView(me);
    case 'voting': return votingView(me);
    default: return resultView();
  }
}

function bar(title, right) {
  return h('div', { class: 'bar' }, h('h2', { text: title }), right || (code ? h('span', { class: 'code', text: '部屋 ' + code }) : null));
}
const modeNote = () => backend.kind === 'local'
  ? h('p', { class: 'notice' }, 'お試しモード：Firebase が未設定のため、このブラウザのタブ間だけで遊べます。')
  : null;

function topView() {
  return [
    h('div', { class: 'hero' }, h('span', { class: 'pot', 'aria-hidden': 'true', text: '🍲' }),
      h('h1', {}, h('small', { text: '具材争奪' }), '鍋ドラフト会議'),
      h('p', { class: 'muted', text: '好きな具材を同時に指名。かぶったら抽選。最後はみんなで「食べたい鍋」に投票！' })),
    h('div', { class: 'card stack' },
      h('label', { class: 'muted small', for: 'nm', text: 'ニックネーム' }),
      textInput('name', { id: 'nm', maxlength: L.NAME_MAX, placeholder: '例：しめのうどん係', autocomplete: 'off' }),
      h('p', { class: 'muted small', text: '※ 本名ではなくニックネームを使ってください。' }),
      ui.error ? h('p', { class: 'error', text: ui.error }) : null,
      h('button', { class: 'primary wide', onclick: createRoom }, '部屋を作る')),
    h('div', { class: 'card stack', style: 'margin-top:14px' },
      h('h3', { text: '招待された部屋に入る' }),
      h('div', { class: 'row' },
        h('div', { class: 'grow' }, textInput('codeInput', { class: 'code-input', maxlength: 4, placeholder: 'ABCD', autocomplete: 'off', 'aria-label': '部屋コード' })),
        h('button', { onclick: () => { const c = ui.codeInput.trim().toUpperCase(); if (c) location.hash = c; } }, '入る'))),
    modeNote(),
    h('p', { class: 'credit' }, '定番具材の写真：Wikimedia Commons・Openverse（', h('a', { href: 'credits.html' }, '出典とライセンス'), '）'),
  ];
}

function closedView() {
  return [bar('参加できません'), h('div', { class: 'card stack' },
    h('p', { text: 'このゲームは進行中のため参加できません。次のゲームが始まる前にリンクを開いてください。' }),
    h('button', { class: 'wide', onclick: () => (location.hash = '') }, 'トップへ'))];
}

function playerList({ status, manage } = {}) {
  const isHost = room.hostId === pid;
  const ids = Object.keys(room.players).sort((a, b) => room.players[a].joinedAt - room.players[b].joinedAt);
  return h('ul', { class: 'players' }, ids.map((id) => {
    const p = room.players[id];
    return h('li', { class: p.skipped ? 'skipped' : '' }, avatar(id),
      h('span', { class: 'grow', style: 'flex:1;min-width:0;overflow-wrap:anywhere', text: p.name }),
      id === room.hostId ? h('span', { class: 'tag host', text: 'ホスト' }) : null,
      id === pid ? h('span', { class: 'tag you', text: 'あなた' }) : null,
      p.skipped ? h('span', { class: 'tag', text: 'スキップ' }) : status ? status(id) : null,
      manage && isHost && id !== pid && !p.skipped
        ? h('button', { class: 'tiny ghost danger', onclick: () => {
          if (confirm(`${p.name} さんを${room.phase === 'lobby' ? '外し' : 'スキップし'}ますか？`)) act((r) => L.skipPlayer(r, pid, id, backend.now()));
        } }, room.phase === 'lobby' ? '外す' : 'スキップ')
        : null);
  }));
}

function lobbyView(me) {
  const isHost = room.hostId === pid;
  const nPlayers = Object.keys(room.players).length;
  const can = L.canStart(room);
  const ingIds = Object.keys(room.ingredients);
  const out = [bar('ロビー')];
  out.push(h('div', { class: 'card stack center' },
    h('p', { class: 'muted small', style: 'margin:0', text: '部屋コード' }),
    h('div', { style: 'font-family:var(--mincho);font-weight:800;font-size:2.4rem;letter-spacing:.3em;color:var(--clay)', text: code }),
    h('div', { class: 'row', style: 'justify-content:center' },
      h('button', { onclick: async () => {
        try { await navigator.clipboard.writeText(inviteUrl()); toast('招待リンクをコピーしました'); }
        catch { prompt('このリンクを友達に送ってください', inviteUrl()); }
      } }, '🔗 リンクをコピー'),
      navigator.share ? h('button', { onclick: () => navigator.share({ title: '鍋ドラフト会議', text: `部屋コード ${code} で鍋ドラフトしよう！`, url: inviteUrl() }).catch(() => {}) }, '📤 共有') : null)));
  if (!me) {
    out.push(h('div', { class: 'card stack', style: 'margin-top:14px' },
      h('h3', { text: 'この部屋に参加する' }),
      nPlayers >= L.MAX_PLAYERS ? h('p', { class: 'error', text: '満員です（8人まで）' }) : [
        textInput('name', { maxlength: L.NAME_MAX, placeholder: 'ニックネーム', autocomplete: 'off', 'aria-label': 'ニックネーム' }),
        h('p', { class: 'muted small', text: '※ 本名ではなくニックネームを使ってください。' }),
        ui.error ? h('p', { class: 'error', text: ui.error }) : null,
        h('button', { class: 'primary wide', onclick: joinCurrent }, '参加する')]));
  }
  out.push(h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { text: `参加者（${nPlayers}/${L.MAX_PLAYERS}）` }), playerList({ manage: true })));
  const quota = room.settings.quota;
  const setQ = (c, v) => act((r) => L.setQuota(r, pid, { ...r.settings.quota, [c]: v }));
  out.push(h('div', { class: 'card stack', style: 'margin-top:14px' },
    h('div', { class: 'row', style: 'justify-content:space-between' },
      h('div', {}, h('h3', { style: 'margin:0', text: '1人あたりの指名数' }), h('span', { class: 'muted small', text: `全${room.settings.picks}巡` })),
      quota ? h('b', { style: 'font-size:1.3rem', text: `計${room.settings.picks}個` })
        : isHost ? h('div', { class: 'stepper' },
          h('button', { 'aria-label': '減らす', disabled: room.settings.picks <= 1, onclick: () => act((r) => L.setPicks(r, pid, r.settings.picks - 1)) }, '−'),
          h('b', { text: room.settings.picks }),
          h('button', { 'aria-label': '増やす', disabled: room.settings.picks >= 10, onclick: () => act((r) => L.setPicks(r, pid, r.settings.picks + 1)) }, '＋'))
          : h('b', { style: 'font-size:1.3rem', text: room.settings.picks + '個' })),
    isHost ? h('label', { class: 'switch' },
      h('input', { type: 'checkbox', checked: !!quota, onchange: (e) => act((r) => L.setQuota(r, pid, e.target.checked ? L.DEFAULT_QUOTA : null)) }),
      h('span', { text: '種類ごとに指名数を決める' })) : null,
    quota ? h('div', { class: 'quota' }, CATEGORIES.map((c) => h('div', { class: 'row', style: 'justify-content:space-between' },
      h('span', { text: c.label }),
      isHost ? h('div', { class: 'stepper' },
        h('button', { 'aria-label': `${c.label}を減らす`, disabled: quota[c.id] <= 0 || room.settings.picks <= 1, onclick: () => setQ(c.id, quota[c.id] - 1) }, '−'),
        h('b', { text: quota[c.id] }),
        h('button', { 'aria-label': `${c.label}を増やす`, disabled: quota[c.id] >= 5 || room.settings.picks >= 10, onclick: () => setQ(c.id, quota[c.id] + 1) }, '＋'))
        : h('b', { text: quota[c.id] + '個' })))) : null));
  const lim = room.settings.timeLimit;
  out.push(h('div', { class: 'card row', style: 'margin-top:14px;justify-content:space-between;flex-wrap:wrap' },
    h('div', {}, h('h3', { style: 'margin:0', text: '指名の制限時間' }), h('span', { class: 'muted small', text: '時間切れはおまかせ指名' })),
    isHost ? h('div', { class: 'seg', role: 'group', 'aria-label': '指名の制限時間' }, L.TIME_LIMITS.map((t) =>
      h('button', { class: t === lim ? 'on' : '', 'aria-pressed': t === lim ? 'true' : 'false', onclick: () => act((r) => L.setTimeLimit(r, pid, t)) }, t ? t + '秒' : 'なし')))
      : h('b', { style: 'font-size:1.3rem', text: lim ? lim + '秒' : 'なし' })));
  const custom = ingIds.filter((i) => room.ingredients[i].by);
  out.push(h('div', { class: 'card stack', style: 'margin-top:14px' },
    h('h3', { text: `具材リスト（${ingIds.length}種）` }),
    me ? h('div', { class: 'stack' },
      h('p', { class: 'muted small', style: 'margin:0', text: 'オリジナル具材を追加できます。ネタ具材も歓迎！' }),
      h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); addCustom(); } },
        ui.newPhoto
          ? h('button', { type: 'button', class: 'photo-pick', 'aria-label': '写真を外す', title: '写真を外す', onclick: () => { ui.newPhoto = null; render(); } },
            h('img', { src: ui.newPhoto, alt: '' }))
          : h('select', { 'aria-label': '絵文字', onchange: (e) => (ui.newEmoji = e.target.value) },
            EMOJIS.map((em) => h('option', { value: em, selected: em === ui.newEmoji, text: em }))),
        h('label', { class: 'photo-btn', title: '写真を付ける' }, '📷',
          h('input', { type: 'file', accept: 'image/*', class: 'visually-hidden', 'aria-label': '写真を付ける', onchange: async (e) => {
            const f = e.target.files && e.target.files[0]; if (!f) return;
            try { ui.newPhoto = await resizeToDataUrl(f); } catch (err) { console.error(err); toast('この画像は使えませんでした'); }
            render();
          } })),
        h('div', { class: 'grow' }, textInput('newIng', { maxlength: L.NAME_MAX, placeholder: '例：チョコレート', autocomplete: 'off', 'aria-label': '追加する具材' })),
        h('button', { type: 'submit', disabled: ui.busy }, '追加')),
      h('div', { class: 'row small' }, h('span', { class: 'muted', text: '種類：' }),
        h('div', { class: 'seg', role: 'group', 'aria-label': '新しい具材の種類' }, CATEGORIES.map((c) =>
          h('button', { type: 'button', class: ui.newCat === c.id ? 'on' : '', 'aria-pressed': ui.newCat === c.id ? 'true' : 'false', onclick: () => { ui.newCat = c.id; render(); } }, c.short))))) : null,
    custom.length ? h('div', { class: 'chips' }, custom.map((i) => h('span', { class: 'chip' }, pic(i, 'ce'), ing(i).name, h('span', { class: 'muted small', text: ` by ${pname(room.ingredients[i].by)}` })))) : null,
    h('details', {}, h('summary', { class: 'muted', text: '定番の具材を見る' }),
      CATEGORIES.map((c) => [h('h4', { class: 'cat-head', text: c.label }),
        h('div', { class: 'grid' }, ingIds.filter((i) => !room.ingredients[i].by && L.catOf(room, i) === c.id).map((i) => h('div', { class: 'ing' }, pic(i), ing(i).name)))]))));
  out.push(modeNote());
  if (me) out.push(h('div', { class: 'dock' }, isHost
    ? h('div', {}, !can.ok ? h('p', { class: 'hint', text: can.reason }) : null,
      h('button', { class: 'primary wide', disabled: !can.ok, onclick: () => act((r) => L.startDraft(r, pid, backend.now())) }, 'ドラフト会議を始める'))
    : h('p', { class: 'hint card', text: 'ホストが開始するのを待っています…' })));
  return out;
}

async function addCustom() {
  const n = ui.newIng.trim(); if (!n || ui.busy) return;
  if (Object.values(room.ingredients).some((i) => i.name === n)) return toast('同じ名前の具材があります');
  const photo = ui.newPhoto;
  ui.busy = true; render();
  const r = await act((x) => L.addIngredient(x, pid, n, ui.newEmoji, ui.newCat));
  const iid = r && Object.keys(r.ingredients).find((k) => r.ingredients[k].name === n && r.ingredients[k].by === pid);
  if (iid && photo) {
    try { await backend.setPhoto(code, iid, photo); } catch (e) { console.error(e); toast('写真を保存できませんでした'); }
  }
  if (iid) { ui.newIng = ''; ui.newPhoto = null; } else toast('追加できませんでした');
  ui.busy = false; render();
}

function myNabe(title) {
  const mine = L.ownedBy(room, pid);
  const slots = [];
  for (let i = mine.length; i < room.settings.picks; i++) slots.push(h('span', { class: 'chip empty', text: '？' }));
  return h('div', { class: 'nabe' }, h('h3', { text: title }), h('div', { class: 'chips', style: 'justify-content:center' }, mine.map(chip), slots));
}

function othersPots() {
  return h('details', { class: 'card', style: 'margin-top:14px' }, h('summary', { style: 'font-weight:700', text: 'みんなの鍋をのぞく' }),
    h('div', { class: 'stack', style: 'margin-top:10px' }, L.activePlayers(room).filter((id) => id !== pid).map((id) =>
      h('div', {}, h('div', { class: 'row', style: 'margin-bottom:6px' }, avatar(id), h('b', { text: pname(id) })),
        h('div', { class: 'chips' }, L.ownedBy(room, id).length ? L.ownedBy(room, id).map(chip) : h('span', { class: 'chip empty', text: 'まだなし' }))))));
}

function draftView(me) {
  const d = room.draft;
  const out = [h('div', { class: 'sticky-top' }, bar('ドラフト会議', h('span', { class: 'pills' }, timerEl(),
    h('span', { class: 'round-pill', text: `第${d.round}巡 / 全${room.settings.picks}巡` }))))];
  out.push(myNabe(me.potName || `${me.name}の鍋`));
  if (d.stage === 'lottery') return out.concat(lotteryView(me), othersPots());
  const need = L.needsPick(room);
  const iNeed = need.includes(pid);
  const pending = d.pending[pid];
  const picked = need.filter((id) => d.pending[id]).length;
  out.push(h('div', { class: 'card', style: 'margin-top:14px' },
    h('h3', { text: d.attempt > 0 ? `再指名中（${picked}/${need.length}人）` : `指名状況（${picked}/${need.length}人）` }),
    playerList({ manage: true, status: (id) => (!need.includes(id) ? h('span', { class: 'tag ok', text: '確定' })
      : d.pending[id] ? h('span', { class: 'tag ok', text: '指名済み' }) : h('span', { class: 'tag wait', text: '考え中…' })) })));
  if (me.skipped) {
    out.push(h('p', { class: 'notice', style: 'margin-top:14px', text: 'あなたはスキップされました。観戦モードです。' }));
  } else if (iNeed) {
    const avail = L.availableFor(room, pid);
    const left = L.remainingQuota(room, pid);
    const cur = ui.selected || pending;
    const tile = (iid) => h('button', {
      class: 'ing' + (cur === iid ? ' sel' : ''), 'aria-pressed': cur === iid ? 'true' : 'false',
      onclick: () => { ui.selected = iid; render(); },
    }, pic(iid), ing(iid).name, room.ingredients[iid].by ? h('span', { class: 'custom', text: '★' }) : null);
    out.push(h('div', { class: 'card stack', style: 'margin-top:14px' },
      h('h3', { text: d.attempt > 0 ? '抽選に外れました…再指名してください' : '指名する具材を選んでください' }),
      d.deadline > 0 ? h('p', { class: 'muted small', style: 'margin:0', text: '時間切れになると、残りの具材からおまかせで指名されます。' }) : null,
      left ? h('p', { class: 'quota-left' }, 'あと指名できる数：', CATEGORIES.map((c) => h('span', { class: 'qchip' + (left[c.id] > 0 ? '' : ' done'), text: `${c.short} ${left[c.id]}` }))) : null,
      left ? CATEGORIES.filter((c) => left[c.id] > 0).map((c) => [h('h4', { class: 'cat-head', text: `${c.label}（あと${left[c.id]}個）` }),
        h('div', { class: 'grid' }, avail.filter((i) => L.catOf(room, i) === c.id).map(tile))])
        : h('div', { class: 'grid' }, avail.map(tile))));
    out.push(h('div', { class: 'dock' },
      pending ? h('p', { class: 'hint', text: `指名済み：${ing(pending).name}（全員そろうまで変更できます）` }) : null,
      h('button', { class: 'primary wide', disabled: !ui.selected || ui.selected === pending,
        onclick: () => { const s = ui.selected; act((r) => L.submitPick(r, pid, s)); } },
        ui.selected && ui.selected !== pending ? `「${ing(ui.selected).name}」を指名する` : pending ? '他の人を待っています…' : '具材を選んでください')));
  } else {
    out.push(h('p', { class: 'notice', style: 'margin-top:14px', text: 'この巡のあなたの具材は確定しました。他の人の再指名を待っています…' }));
  }
  out.push(othersPots());
  return out;
}

// 重複した具材のくじ引き：指名した人が自分で封筒を1つ選ぶ
function lotteryView(me) {
  const d = room.draft;
  const mineLeft = d.lotteries.some((l) => l.contenders.includes(pid) && l.draws[pid] === undefined);
  return [
    h('p', { class: 'notice', style: 'margin-top:14px', text: mineLeft
      ? '重複しました！封筒を1つ選んでください。全員が選んだら一斉に開封します。'
      : '抽選中…全員が封筒を選んだら一斉に開封します。' }),
    d.lotteries.map((l, li) => h('div', { class: 'card stack lot-card', style: 'margin-top:14px' },
      h('div', { class: 'row' }, h('span', { class: 'lot-pic' }, pic(l.iid)),
        h('div', { class: 'grow' }, h('h3', { text: `「${ing(l.iid).name}」抽選` }),
          h('div', { class: 'muted small', text: l.contenders.map(pname).join(' ・ ') + ' が指名' }))),
      h('div', { class: 'envelopes' }, l.contenders.map((_, env) => {
        const owner = Object.keys(l.draws).find((p) => l.draws[p] === env);
        const canDraw = !me.skipped && l.contenders.includes(pid) && l.draws[pid] === undefined && !owner;
        return h('button', { class: 'envelope' + (owner ? ' taken' : '') + (owner === pid ? ' mine' : ''), disabled: !canDraw,
          'aria-label': `封筒${env + 1}` + (owner ? `（${pname(owner)}）` : ''),
          onclick: () => act((r) => L.drawEnvelope(r, pid, li, env)) },
          h('span', { class: 'env-no', text: '交渉権' }), h('span', { class: 'env-name', text: owner ? pname(owner) : `${env + 1}` }));
      })))),
  ];
}

function namingView(me) {
  const act_ = L.activePlayers(room);
  const ready = act_.filter((id) => room.players[id].ready).length;
  const out = [bar('鍋に名前をつけよう')];
  out.push(myNabe(me.ready ? L.potName(room, pid) : 'あなたの鍋'));
  if (me.skipped) out.push(h('p', { class: 'notice', style: 'margin-top:14px', text: 'あなたはスキップされました。観戦モードです。' }));
  else if (!me.ready) {
    out.push(h('div', { class: 'card stack', style: 'margin-top:14px' },
      h('h3', { text: '鍋の名前' }),
      textInput('potName', { maxlength: L.POT_NAME_MAX, placeholder: `${me.name}の鍋`, autocomplete: 'off', 'aria-label': '鍋の名前' }),
      h('p', { class: 'muted small', style: 'margin:0', text: '空欄なら「' + me.name + 'の鍋」になります。投票でアピールしよう！' })));
    out.push(h('div', { class: 'dock' }, h('button', { class: 'primary wide', onclick: () => { const n = ui.potName; act((r) => L.setReady(L.setPotName(r, pid, n), pid)); } }, 'この名前で決定')));
  }
  out.push(h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { text: `準備完了（${ready}/${act_.length}人）` }),
    playerList({ manage: true, status: (id) => room.players[id].ready ? h('span', { class: 'tag ok', text: '決定' }) : h('span', { class: 'tag wait', text: '考え中…' }) })));
  return out;
}

function potCard(id, extra) {
  return [h('div', { class: 'row', style: 'margin-bottom:6px' }, avatar(id),
    h('div', { class: 'grow' }, h('div', { class: 'pot-title', text: L.potName(room, id) }), h('div', { class: 'muted small', text: `${pname(id)} さんの鍋` })), extra),
  h('div', { class: 'chips' }, L.ownedBy(room, id).map(chip))];
}

function votingView(me) {
  const act_ = L.activePlayers(room);
  const voted = act_.filter((id) => room.votes[id]).length;
  const mine = room.votes[pid];
  const canVote = !me.skipped;
  const out = [bar('食べたい鍋に投票')];
  out.push(h('p', { class: 'notice', text: canVote ? '一番食べたい鍋に1票！（自分の鍋には入れられません。全員がそろうまで変更OK）' : 'あなたはスキップされました。観戦モードです。' }));
  out.push(h('div', { class: 'stack', style: 'margin-top:12px' }, act_.map((id) => id === pid
    ? h('div', { class: 'card pot-card' }, potCard(id, h('span', { class: 'tag you', text: 'あなたの鍋' })))
    : h('button', { class: 'card pot-card' + (mine === id ? ' voted' : ''), disabled: !canVote, 'aria-pressed': mine === id ? 'true' : 'false',
      onclick: () => act((r) => L.castVote(r, pid, id)) }, potCard(id, mine === id ? h('span', { class: 'tag you', text: '投票中' }) : null)))));
  out.push(h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { text: `投票済み（${voted}/${act_.length}人）` }),
    playerList({ manage: true, status: (id) => room.votes[id] ? h('span', { class: 'tag ok', text: '投票済み' }) : h('span', { class: 'tag wait', text: '考え中…' }) })));
  return out;
}

function resultView() {
  const t = L.tally(room);
  const isHost = room.hostId === pid;
  const top = t.filter((x) => x.rank === 1);
  const out = [bar('結果発表')];
  out.push(h('div', { class: 'card winner stack center' }, h('span', { class: 'crown', 'aria-hidden': 'true', text: '👑' }),
    h('p', { class: 'muted', style: 'margin:0', text: top.length > 1 ? '優勝（同票）' : '優勝' }),
    top.map((x) => h('div', {}, h('h2', { style: 'font-size:1.6rem', text: L.potName(room, x.pid) }),
      h('p', { class: 'muted', style: 'margin:4px 0', text: `${pname(x.pid)} さん・${x.votes}票` }),
      h('div', { class: 'chips', style: 'justify-content:center' }, L.ownedBy(room, x.pid).map(chip))))));
  out.push(h('div', { class: 'stack', style: 'margin-top:14px' }, t.map((x) => h('div', { class: 'card row', style: 'align-items:flex-start' },
    h('span', { class: 'rank', text: x.rank + '位' }),
    h('div', { class: 'grow' }, potCard(x.pid, h('b', { style: 'white-space:nowrap', text: x.votes + '票' })))))));
  out.push(h('div', { class: 'dock' }, isHost
    ? h('button', { class: 'primary wide', onclick: () => act((r) => L.rematch(r, pid)) }, '同じメンバーでもう一回')
    : h('button', { class: 'wide', onclick: () => (location.hash = '') }, 'トップへ戻る')));
  return out;
}

// ---------- 公開演出（ドラフト会議の中継風。音声なし・字幕のみ） ----------
let overlayTimers = [];
function closeOverlay() {
  overlayTimers.forEach(clearTimeout); overlayTimers = [];
  $overlay.hidden = true; $overlay.replaceChildren();
}
function later(ms, fn) { overlayTimers.push(setTimeout(fn, ms)); }
function stage(label, body) {
  const skip = h('button', { class: 'skip', onclick: closeOverlay }, '閉じる ›');
  $overlay.replaceChildren(h('div', { class: 'stage', role: 'dialog', 'aria-label': label, 'aria-live': 'polite' }, body, skip));
  $overlay.hidden = false;
}
function bigPic(r, iid) {
  const i = r.ingredients[iid];
  const src = i && (!i.by && PRESET_PHOTOS[i.name] ? PRESET_PHOTOS[i.name].src : isPhoto(photos[iid]) ? photos[iid] : null);
  return src ? h('img', { class: 'big-pic', src, alt: '' }) : h('span', { class: 'big-pic emoji', text: i ? i.emoji : '❓' });
}

function showReveal(r) {
  overlayTimers.forEach(clearTimeout); overlayTimers = [];
  const rv = r.draft.reveal;
  const [round, attempt] = rv.key.split('-').map(Number);
  const name = (id) => (r.players[id] ? r.players[id].name : '？');
  const iname = (iid) => (r.ingredients[iid] ? r.ingredients[iid].name : '？');
  const order = Object.keys(rv.picks).sort((a, b) => ((r.players[a] || {}).joinedAt || 0) - ((r.players[b] || {}).joinedAt || 0));
  const conflictOf = new Map(rv.conflicts.map((c) => [c.iid, c]));
  const heading = `第${round}巡${attempt > 0 ? '（再指名）' : ''} 選択希望食材`;
  const head = h('div', { class: 'st-head' }, h('span', { class: 'st-badge', text: 'ドラフト会議' }), h('span', { text: heading }));
  const sub = h('div', { class: 'subtitle' });
  const slot = h('div', { class: 'st-body' });
  stage('指名公開', [head, slot, sub]);
  const say = (t) => { sub.textContent = t; sub.classList.remove('in'); void sub.offsetWidth; sub.classList.add('in'); };
  slot.replaceChildren(h('div', { class: 'st-title', text: heading }), h('div', { class: 'st-note', text: `${order.length}人の指名を発表します` }));
  say(`それでは、第${round}巡${attempt > 0 ? '再指名' : ''}の選択希望食材を発表します。`);
  order.forEach((id, i) => later(1500 + 2500 * i, () => {
    const iid = rv.picks[id];
    const auto = rv.auto && rv.auto[id];
    slot.replaceChildren(h('div', { class: 'st-card' },
      h('div', { class: 'st-who' }, h('small', { text: `第${round}巡 選択希望食材` }), name(id)),
      h('div', { class: 'st-pick' }, bigPic(r, iid), h('div', { class: 'st-iname', text: iname(iid) })),
      auto ? h('div', { class: 'st-auto', text: '⏱ 時間切れ・おまかせ指名' }) : null));
    say(`${name(id)}、第${round}巡選択希望食材、「${iname(iid)}」${auto ? '（おまかせ）' : ''}`);
  }));
  later(1500 + 2500 * order.length, () => {
    slot.replaceChildren(h('ul', { class: 'st-list' }, order.map((id) => {
      const c = conflictOf.get(rv.picks[id]);
      return h('li', { class: c ? 'dup' : '' }, h('span', { class: 'who', text: name(id) }),
        h('span', { class: 'what', text: iname(rv.picks[id]) }), c ? h('span', { class: 'dup-tag', text: '重複' }) : null);
    })));
    if (rv.conflicts.length) say(rv.conflicts.map((c) => `「${iname(c.iid)}」は ${c.contenders.map(name).join('・')} が重複。抽選を行います。`).join(' '));
    else say(attempt > 0 || round > 1 ? 'この巡の指名がすべて確定しました。' : '重複なし。全員の指名が確定しました。');
    later(rv.conflicts.length ? 2500 : 1500, closeOverlay);
  });
}

// 抽選結果：「せーの」で一斉に封筒を開ける
function showLotteryResult(r) {
  overlayTimers.forEach(clearTimeout); overlayTimers = [];
  const res = r.draft.result;
  const name = (id) => (r.players[id] ? r.players[id].name : '？');
  const iname = (iid) => (r.ingredients[iid] ? r.ingredients[iid].name : '？');
  const sub = h('div', { class: 'subtitle' });
  const say = (t) => { sub.textContent = t; sub.classList.remove('in'); void sub.offsetWidth; sub.classList.add('in'); };
  const count = h('div', { class: 'countdown', text: '' });
  const boards = res.contests.map((c) => {
    const envs = c.contenders.map((_, env) => {
      const who = Object.keys(c.draws).find((p) => c.draws[p] === env);
      const flap = h('span', { class: 'env-result', text: '' });
      const el = h('div', { class: 'envelope big' }, h('span', { class: 'env-no', text: '交渉権' }), h('span', { class: 'env-name', text: who ? name(who) : '—' }), flap);
      return { el, flap, win: env === c.winEnv };
    });
    return { c, envs, el: h('div', { class: 'lot-board' },
      h('div', { class: 'row', style: 'justify-content:center' }, bigPic(r, c.iid), h('div', { class: 'st-iname', text: `「${iname(c.iid)}」` })),
      h('div', { class: 'envelopes' }, envs.map((e) => e.el))) };
  });
  stage('抽選結果', [h('div', { class: 'st-head' }, h('span', { class: 'st-badge', text: '抽選' }), h('span', { text: '交渉権確定の封筒は…' })),
    h('div', { class: 'st-body' }, boards.map((b) => b.el), count), sub]);
  say('封筒を一斉に開封します。せーの…');
  ['3', '2', '1'].forEach((t, i) => later(800 + 800 * i, () => { count.textContent = t; count.classList.remove('pop'); void count.offsetWidth; count.classList.add('pop'); }));
  later(3200, () => {
    count.textContent = 'オープン！';
    for (const b of boards) for (const e of b.envs) {
      e.el.classList.add('open', e.win ? 'win' : 'lose');
      e.flap.textContent = e.win ? '交渉権確定' : '残念';
    }
    say(res.contests.map((c) => `「${iname(c.iid)}」の交渉権は ${name(c.winner)} に決定！`).join(' '));
  });
  const lost = res.contests.some((c) => c.contenders.includes(pid) && c.winner !== pid);
  later(5200, () => { if (lost) say('外れた人は、残りの具材から再指名してください。'); });
  later(L.LOTTERY_SHOW_MS, closeOverlay);
}

// ---------- 起動 ----------
(async () => {
  try { backend = await getBackend(); }
  catch (e) { console.error(e); $app.replaceChildren(h('p', { class: 'error center', text: 'サーバーに接続できませんでした。設定を確認してください。' })); return; }
  window.addEventListener('hashchange', route);
  route();
})();
