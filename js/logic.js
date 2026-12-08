// 鍋ドラフト会議のルール（純粋関数）。すべての関数は渡された room を変更せず、新しい room を返す。
// 変化がないときは元の room をそのまま返す。

export const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const NAME_MAX = 20;
export const POT_NAME_MAX = 30;

const clone = (o) => structuredClone(o);
const asArray = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.keys(v).sort((a, b) => a - b).map((k) => v[k]) : []);

export function genRoomCode(rand = Math.random) {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)];
  return s;
}

export function seededRandom(seedStr) {
  // FNV-1a ハッシュ → mulberry32
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cleanName(name, max) {
  if (typeof name !== 'string') return '';
  const t = name.trim();
  return t.length >= 1 && t.length <= max ? t : '';
}

// Firebase は空オブジェクト・null を保存せず、配列をオブジェクトにすることがある。読み込み時に形を戻す。
export function normalize(room) {
  if (!room) return null;
  const r = clone(room);
  r.settings = { picks: 5, ...(r.settings || {}) };
  r.players = r.players || {};
  for (const p of Object.values(r.players)) {
    p.skipped = !!p.skipped; p.ready = !!p.ready; p.potName = p.potName || '';
  }
  r.ingredients = r.ingredients || {};
  for (const i of Object.values(r.ingredients)) i.by = i.by || null;
  r.votes = r.votes || {};
  if (r.draft) {
    r.draft.pending = r.draft.pending || {};
    r.draft.owned = r.draft.owned || {};
    if (r.draft.reveal) {
      r.draft.reveal.picks = r.draft.reveal.picks || {};
      r.draft.reveal.contests = asArray(r.draft.reveal.contests).map((c) => ({ ...c, contenders: asArray(c.contenders) }));
    } else r.draft.reveal = null;
  } else r.draft = null;
  return r;
}

export function newRoom(code, hostId, hostName, presets, now = Date.now()) {
  const ingredients = {};
  presets.forEach((p, i) => { ingredients['p' + String(i).padStart(2, '0')] = { name: p.name, emoji: p.emoji, by: null }; });
  return {
    code, hostId, createdAt: now, phase: 'lobby', settings: { picks: 5 },
    players: { [hostId]: { name: cleanName(hostName, NAME_MAX) || 'ホスト', joinedAt: now, skipped: false, potName: '', ready: false } },
    ingredients, draft: null, votes: {},
  };
}

export function joinRoom(room, pid, name, now = Date.now()) {
  const n = cleanName(name, NAME_MAX);
  if (!n) return room;
  if (room.players[pid]) {
    if (room.players[pid].name === n) return room;
    const r = clone(room); r.players[pid].name = n; return r;
  }
  if (room.phase !== 'lobby' || Object.keys(room.players).length >= MAX_PLAYERS) return room;
  const r = clone(room);
  r.players[pid] = { name: n, joinedAt: now, skipped: false, potName: '', ready: false };
  return r;
}

export function setPicks(room, actor, n) {
  if (actor !== room.hostId || room.phase !== 'lobby' || !Number.isInteger(n) || n < 1 || n > 10) return room;
  const r = clone(room); r.settings.picks = n; return r;
}

export function addIngredient(room, pid, name, emoji = '🍲') {
  const n = cleanName(name, NAME_MAX);
  if (room.phase !== 'lobby' || !room.players[pid] || !n) return room;
  if (Object.values(room.ingredients).some((i) => i.name === n)) return room;
  if (Object.keys(room.ingredients).length >= 120) return room;
  const r = clone(room);
  let k = 1; while (r.ingredients['c' + k]) k++;
  r.ingredients['c' + k] = { name: n, emoji: typeof emoji === 'string' && emoji.length <= 8 && emoji ? emoji : '🍲', by: pid };
  return r;
}

export function activePlayers(room) {
  return Object.entries(room.players).filter(([, p]) => !p.skipped)
    .sort((a, b) => a[1].joinedAt - b[1].joinedAt || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
}

export function ownedBy(room, pid) {
  if (!room.draft) return [];
  return Object.keys(room.draft.owned).filter((iid) => room.draft.owned[iid] === pid).sort();
}

export function availableIngredients(room) {
  const owned = room.draft ? room.draft.owned : {};
  return Object.keys(room.ingredients).filter((iid) => !owned[iid]);
}

export function needsPick(room) {
  if (room.phase !== 'draft' || !room.draft) return [];
  return activePlayers(room).filter((pid) => ownedBy(room, pid).length < room.draft.round);
}

export function canStart(room) {
  const n = activePlayers(room).length;
  if (n < MIN_PLAYERS) return { ok: false, reason: `あと${MIN_PLAYERS - n}人以上の参加が必要です` };
  if (n > MAX_PLAYERS) return { ok: false, reason: `参加できるのは${MAX_PLAYERS}人までです` };
  const need = n * room.settings.picks;
  const have = Object.keys(room.ingredients).length;
  if (have < need) return { ok: false, reason: `具材が足りません（${n}人×${room.settings.picks}個＝${need}個必要、いまは${have}個）` };
  return { ok: true };
}

export function startDraft(room, actor = room.hostId) {
  if (actor !== room.hostId || room.phase !== 'lobby' || !canStart(room).ok) return room;
  const r = clone(room);
  r.phase = 'draft';
  r.draft = { round: 1, attempt: 0, pending: {}, owned: {}, reveal: null };
  r.votes = {};
  return r;
}

export function submitPick(room, pid, iid) {
  if (room.phase !== 'draft' || !needsPick(room).includes(pid)) return room;
  if (!room.ingredients[iid] || room.draft.owned[iid]) return room;
  if (room.draft.pending[pid] === iid) return room;
  const r = clone(room); r.draft.pending[pid] = iid; return r;
}

export function cancelPick(room, pid) {
  if (room.phase !== 'draft' || !room.draft.pending[pid]) return room;
  const r = clone(room); delete r.draft.pending[pid]; return r;
}

export function resolveKey(room) {
  return room.draft ? `${room.draft.round}-${room.draft.attempt}` : '';
}

export function readyToResolve(room) {
  const need = needsPick(room);
  return need.length > 0 && need.every((pid) => room.draft.pending[pid]);
}

export function resolve(room) {
  const r = clone(room);
  const d = r.draft;
  const need = needsPick(room);
  const byIid = {};
  for (const pid of need) (byIid[d.pending[pid]] ||= []).push(pid);
  const contests = [];
  for (const iid of Object.keys(byIid).sort()) {
    const cs = byIid[iid].sort();
    let winner = cs[0];
    if (cs.length > 1) {
      const rnd = seededRandom(`${r.code}-${d.round}-${d.attempt}-${iid}`);
      winner = cs[Math.floor(rnd() * cs.length)];
      contests.push({ iid, contenders: cs, winner });
    }
    d.owned[iid] = winner;
  }
  const picks = {};
  for (const pid of need) picks[pid] = d.pending[pid];
  d.reveal = { key: resolveKey(room), picks, contests };
  d.pending = {};
  d.attempt += 1;
  advanceDraft(r);
  return r;
}

function advanceDraft(r) {
  const d = r.draft;
  if (needsPick(r).length === 0) {
    if (d.round >= r.settings.picks) { r.phase = 'naming'; }
    else { d.round += 1; d.attempt = 0; }
  }
}

export function applyResolution(room, expectedKey) {
  if (room.phase !== 'draft' || resolveKey(room) !== expectedKey || !readyToResolve(room)) return room;
  return resolve(room);
}

export function setPotName(room, pid, name) {
  if (room.phase !== 'naming' || !room.players[pid]) return room;
  const n = typeof name === 'string' ? name.trim().slice(0, POT_NAME_MAX) : '';
  if (room.players[pid].potName === n) return room;
  const r = clone(room); r.players[pid].potName = n; return r;
}

export function potName(room, pid) {
  const p = room.players[pid];
  return (p && p.potName) || `${p ? p.name : '？'}の鍋`;
}

export function setReady(room, pid) {
  if (room.phase !== 'naming' || !room.players[pid] || room.players[pid].ready) return room;
  const r = clone(room); r.players[pid].ready = true; checkPhase(r); return r;
}

export function castVote(room, voter, target) {
  const act = activePlayers(room);
  if (room.phase !== 'voting' || voter === target || !act.includes(voter) || !act.includes(target)) return room;
  if (room.votes[voter] === target) return room;
  const r = clone(room); r.votes[voter] = target; checkPhase(r); return r;
}

// skip などで条件が満たされた場合も含め、次のフェーズに進める
function checkPhase(r) {
  const act = activePlayers(r);
  if (r.phase === 'draft') {
    if (needsPick(r).length === 0) advanceDraft(r);
  } else if (r.phase === 'naming') {
    if (act.length > 0 && act.every((p) => r.players[p].ready)) r.phase = 'voting';
  }
  if (r.phase === 'voting') {
    if (act.length < 2) r.phase = 'result';
    else if (act.every((p) => r.votes[p] && act.includes(r.votes[p]))) r.phase = 'result';
  }
}

export function skipPlayer(room, actor, target) {
  if (actor !== room.hostId || actor === target || !room.players[target] || room.players[target].skipped) return room;
  if (room.phase === 'lobby') {
    const r = clone(room); delete r.players[target]; return r;
  }
  const r = clone(room);
  r.players[target].skipped = true;
  if (r.draft) delete r.draft.pending[target];
  delete r.votes[target];
  for (const v of Object.keys(r.votes)) if (r.votes[v] === target) delete r.votes[v];
  checkPhase(r);
  return r;
}

export function tally(room) {
  const act = activePlayers(room);
  const count = Object.fromEntries(act.map((p) => [p, 0]));
  for (const [v, t] of Object.entries(room.votes)) if (act.includes(v) && t in count) count[t]++;
  const list = act.map((pid) => ({ pid, votes: count[pid] })).sort((a, b) => b.votes - a.votes);
  list.forEach((x, i) => { x.rank = i > 0 && list[i - 1].votes === x.votes ? list[i - 1].rank : i + 1; });
  return list;
}

export function rematch(room, actor) {
  if (actor !== room.hostId || room.phase !== 'result') return room;
  const r = clone(room);
  for (const p of Object.values(r.players)) { p.skipped = false; p.potName = ''; p.ready = false; }
  r.phase = 'lobby'; r.draft = null; r.votes = {};
  return r;
}
