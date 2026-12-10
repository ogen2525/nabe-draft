// 鍋ドラフト会議のルール（純粋関数）。すべての関数は渡された room を変更せず、新しい room を返す。
// 変化がないときは元の room をそのまま返す。

export const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const NAME_MAX = 20;
export const POT_NAME_MAX = 30;
export const CAT_IDS = ['yasai', 'niku', 'sonota']; // 具材の種類
export const CAT_LABELS = { yasai: '野菜・きのこ', niku: '肉・魚介', sonota: '豆腐・練り物・ほか' };
export const DEFAULT_QUOTA = { yasai: 2, niku: 2, sonota: 1 };
export const TIME_LIMITS = [0, 30, 60, 90]; // 指名の制限時間（秒）。0 は無制限
export const LOTTERY_LIMIT = 20; // くじ引きの制限時間（秒）
export const LOTTERY_SHOW_MS = 7000; // 「せーの」から開封までの演出時間
// 指名公開の演出時間（ミリ秒）。締め切りはこのぶん後ろにずらす
export const revealMs = (n, conflict) => 1500 + 2500 * n + (conflict ? 2500 : 1500);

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
  for (const i of Object.values(r.ingredients)) { i.by = i.by || null; i.cat = CAT_IDS.includes(i.cat) ? i.cat : 'sonota'; }
  r.votes = r.votes || {};
  r.settings.timeLimit = r.settings.timeLimit ?? 60;
  r.settings.quota = r.settings.quota ? { yasai: 0, niku: 0, sonota: 0, ...r.settings.quota } : null;
  if (r.draft) {
    const d = r.draft;
    d.stage = d.stage || 'pick';
    d.deadline = d.deadline || 0;
    d.pending = d.pending || {};
    d.owned = d.owned || {};
    d.lotteries = asArray(d.lotteries).map((l) => ({ ...l, contenders: asArray(l.contenders), draws: l.draws || {} }));
    if (d.reveal) {
      d.reveal.picks = d.reveal.picks || {};
      d.reveal.auto = d.reveal.auto || {};
      d.reveal.conflicts = asArray(d.reveal.conflicts).map((c) => ({ ...c, contenders: asArray(c.contenders) }));
    } else d.reveal = null;
    if (d.result) {
      d.result.contests = asArray(d.result.contests).map((c) => ({ ...c, contenders: asArray(c.contenders), draws: c.draws || {} }));
    } else d.result = null;
  } else r.draft = null;
  return r;
}

export function newRoom(code, hostId, hostName, presets, now = Date.now()) {
  const ingredients = {};
  presets.forEach((p, i) => { ingredients['p' + String(i).padStart(2, '0')] = { name: p.name, emoji: p.emoji, by: null, cat: CAT_IDS.includes(p.cat) ? p.cat : 'sonota' }; });
  return {
    code, hostId, createdAt: now, phase: 'lobby', settings: { picks: 5, timeLimit: 60, quota: null },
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
  if (actor !== room.hostId || room.phase !== 'lobby' || room.settings.quota || !Number.isInteger(n) || n < 1 || n > 10) return room;
  const r = clone(room); r.settings.picks = n; return r;
}

// 種類ごとの指名数。null で「種類を問わない」に戻す。合計が全体の指名数になる
export function setQuota(room, actor, quota) {
  if (actor !== room.hostId || room.phase !== 'lobby') return room;
  if (quota === null) {
    if (!room.settings.quota) return room;
    const r = clone(room); r.settings.quota = null; return r;
  }
  const q = {};
  for (const c of CAT_IDS) {
    const v = quota && quota[c];
    if (!Number.isInteger(v) || v < 0 || v > 5) return room;
    q[c] = v;
  }
  const sum = CAT_IDS.reduce((a, c) => a + q[c], 0);
  if (sum < 1 || sum > 10) return room;
  const r = clone(room); r.settings.quota = q; r.settings.picks = sum; return r;
}

export function catOf(room, iid) {
  const i = room.ingredients[iid];
  return i && CAT_IDS.includes(i.cat) ? i.cat : 'sonota';
}

// その人がまだ指名できる数（種類ごと）。種類を問わない設定なら null
export function remainingQuota(room, pid) {
  const q = room.settings.quota;
  if (!q) return null;
  const left = { ...q };
  for (const iid of ownedBy(room, pid)) left[catOf(room, iid)] -= 1;
  return left;
}

// その人が今指名できる具材
export function availableFor(room, pid) {
  const left = remainingQuota(room, pid);
  const avail = availableIngredients(room);
  return left ? avail.filter((iid) => left[catOf(room, iid)] > 0) : avail;
}

export function setTimeLimit(room, actor, sec) {
  if (actor !== room.hostId || room.phase !== 'lobby' || !TIME_LIMITS.includes(sec)) return room;
  const r = clone(room); r.settings.timeLimit = sec; return r;
}

export function addIngredient(room, pid, name, emoji = '🍲', cat = 'sonota') {
  const n = cleanName(name, NAME_MAX);
  if (room.phase !== 'lobby' || !room.players[pid] || !n) return room;
  if (Object.values(room.ingredients).some((i) => i.name === n)) return room;
  if (Object.keys(room.ingredients).length >= 120) return room;
  const r = clone(room);
  let k = 1; while (r.ingredients['c' + k]) k++;
  r.ingredients['c' + k] = { name: n, emoji: typeof emoji === 'string' && emoji.length <= 8 && emoji ? emoji : '🍲', by: pid, cat: CAT_IDS.includes(cat) ? cat : 'sonota' };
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
  if (room.phase !== 'draft' || !room.draft || room.draft.stage !== 'pick') return [];
  return activePlayers(room).filter((pid) => ownedBy(room, pid).length < room.draft.round);
}

export function canStart(room) {
  const n = activePlayers(room).length;
  if (n < MIN_PLAYERS) return { ok: false, reason: `あと${MIN_PLAYERS - n}人以上の参加が必要です` };
  if (n > MAX_PLAYERS) return { ok: false, reason: `参加できるのは${MAX_PLAYERS}人までです` };
  const need = n * room.settings.picks;
  const have = Object.keys(room.ingredients).length;
  if (have < need) return { ok: false, reason: `具材が足りません（${n}人×${room.settings.picks}個＝${need}個必要、いまは${have}個）` };
  const q = room.settings.quota;
  if (q) {
    for (const c of CAT_IDS) {
      const supply = Object.keys(room.ingredients).filter((iid) => catOf(room, iid) === c).length;
      if (supply < n * q[c]) return { ok: false, reason: `「${CAT_LABELS[c]}」の具材が足りません（${n}人×${q[c]}個＝${n * q[c]}個必要、いまは${supply}個）` };
    }
  }
  return { ok: true };
}

export function startDraft(room, actor = room.hostId, now = Date.now()) {
  if (actor !== room.hostId || room.phase !== 'lobby' || !canStart(room).ok) return room;
  const r = clone(room);
  r.phase = 'draft';
  r.draft = { round: 1, attempt: 0, stage: 'pick', deadline: 0, pending: {}, owned: {}, lotteries: [], reveal: null, result: null };
  setDeadline(r, now, 0);
  r.votes = {};
  return r;
}

// 指名の締め切り：演出時間 delay のあとから制限時間を数える。無制限なら 0
function setDeadline(r, now, delay) {
  const lim = r.settings.timeLimit;
  r.draft.deadline = lim > 0 ? now + delay + lim * 1000 : 0;
}

export function submitPick(room, pid, iid) {
  if (room.phase !== 'draft' || !needsPick(room).includes(pid)) return room;
  if (!room.ingredients[iid] || room.draft.owned[iid]) return room;
  if (!availableFor(room, pid).includes(iid)) return room;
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

export function isOverdue(room, now) {
  return !!(room.draft && room.draft.deadline > 0 && now >= room.draft.deadline);
}

export function readyToResolve(room) {
  const need = needsPick(room);
  return need.length > 0 && need.every((pid) => room.draft.pending[pid]);
}

// 全員の指名を公開する。時間切れの人には残りからランダムに自動指名する。重複があればくじ引きへ
function resolvePicks(room, now) {
  const r = clone(room);
  const d = r.draft;
  const key = resolveKey(room);
  const need = needsPick(room);
  const picks = {}, auto = {};
  for (const pid of need) {
    let iid = d.pending[pid];
    // おまかせ指名は、ほかの人が指名済みの具材をなるべく避ける（無用な抽選を作らない）
    const all = availableFor(room, pid).sort();
    const taken = new Set([...Object.values(d.pending), ...Object.values(picks)]);
    const free = all.filter((i) => !taken.has(i));
    const avail = free.length ? free : all;
    if (!iid && avail.length) {
      iid = avail[Math.floor(seededRandom(`${r.code}-${key}-auto-${pid}`)() * avail.length)];
      auto[pid] = true;
    }
    if (iid) picks[pid] = iid;
  }
  const byIid = {};
  for (const pid of Object.keys(picks).sort()) (byIid[picks[pid]] ||= []).push(pid);
  const conflicts = [];
  for (const iid of Object.keys(byIid).sort()) {
    if (byIid[iid].length === 1) d.owned[iid] = byIid[iid][0];
    else conflicts.push({ iid, contenders: byIid[iid] });
  }
  d.reveal = { key, picks, auto, conflicts };
  d.pending = {};
  const shown = revealMs(Object.keys(picks).length, conflicts.length > 0);
  if (conflicts.length) {
    d.stage = 'lottery';
    d.lotteries = conflicts.map((c) => ({ iid: c.iid, contenders: c.contenders, draws: {} }));
    d.deadline = r.settings.timeLimit > 0 ? now + shown + LOTTERY_LIMIT * 1000 : 0;
  } else {
    d.attempt += 1;
    advanceDraft(r);
    if (r.phase === 'draft') setDeadline(r, now, shown);
  }
  return r;
}

function advanceDraft(r) {
  const d = r.draft;
  if (needsPick(r).length === 0) {
    if (d.round >= r.settings.picks) { r.phase = 'naming'; d.deadline = 0; }
    else { d.round += 1; d.attempt = 0; }
  }
}

export function applyResolution(room, expectedKey, now = Date.now()) {
  if (room.phase !== 'draft' || resolveKey(room) !== expectedKey) return room;
  if (room.draft.stage !== 'pick' || needsPick(room).length === 0) return room;
  if (!readyToResolve(room) && !isOverdue(room, now)) return room;
  return resolvePicks(room, now);
}

// ---- くじ引き ----
export function drawEnvelope(room, pid, li, env) {
  const d = room.draft;
  if (room.phase !== 'draft' || !d || d.stage !== 'lottery') return room;
  const l = d.lotteries[li];
  if (!l || !l.contenders.includes(pid) || l.draws[pid] !== undefined) return room;
  if (!Number.isInteger(env) || env < 0 || env >= l.contenders.length || Object.values(l.draws).includes(env)) return room;
  const r = clone(room); r.draft.lotteries[li].draws[pid] = env; return r;
}

export function lotteryReady(room) {
  const d = room.draft;
  return !!(d && d.stage === 'lottery' && d.lotteries.every((l) => l.contenders.every((p) => l.draws[p] !== undefined)));
}

export function applyLottery(room, expectedKey, now = Date.now()) {
  if (room.phase !== 'draft' || resolveKey(room) !== expectedKey || room.draft.stage !== 'lottery') return room;
  if (!lotteryReady(room) && !isOverdue(room, now)) return room;
  const r = clone(room);
  const d = r.draft;
  const key = resolveKey(room);
  const contests = d.lotteries.map((l) => {
    const draws = { ...l.draws };
    for (const p of l.contenders) {
      if (draws[p] !== undefined) continue;
      let e = 0; while (Object.values(draws).includes(e)) e++;
      draws[p] = e; // 引かなかった人には残りの封筒を自動で割り当てる
    }
    const winEnv = Math.floor(seededRandom(`${r.code}-${key}-${l.iid}`)() * l.contenders.length);
    const winner = l.contenders.find((p) => draws[p] === winEnv);
    d.owned[l.iid] = winner;
    return { iid: l.iid, contenders: l.contenders, draws, winner, winEnv };
  });
  d.result = { key, contests };
  finishLottery(r, now, LOTTERY_SHOW_MS);
  return r;
}

function finishLottery(r, now, delay) {
  const d = r.draft;
  d.lotteries = [];
  d.stage = 'pick';
  d.attempt += 1;
  advanceDraft(r);
  if (r.phase === 'draft') setDeadline(r, now, delay);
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
function checkPhase(r, now = Date.now()) {
  const act = activePlayers(r);
  if (r.phase === 'draft' && r.draft.stage === 'pick') {
    const before = resolveKey(r);
    if (needsPick(r).length === 0) advanceDraft(r);
    if (r.phase === 'draft' && resolveKey(r) !== before) setDeadline(r, now, 0);
  } else if (r.phase === 'naming') {
    if (act.length > 0 && act.every((p) => r.players[p].ready)) r.phase = 'voting';
  }
  if (r.phase === 'voting') {
    if (act.length < 2) r.phase = 'result';
    else if (act.every((p) => r.votes[p] && act.includes(r.votes[p]))) r.phase = 'result';
  }
}

export function skipPlayer(room, actor, target, now = Date.now()) {
  if (actor !== room.hostId || actor === target || !room.players[target] || room.players[target].skipped) return room;
  if (room.phase === 'lobby') {
    const r = clone(room); delete r.players[target]; return r;
  }
  const r = clone(room);
  r.players[target].skipped = true;
  if (r.draft) {
    delete r.draft.pending[target];
    if (r.draft.stage === 'lottery') {
      // くじ引き中ならその人を外す。残りが1人なら、その人が獲得する
      r.draft.lotteries = r.draft.lotteries.flatMap((l) => {
        const cs = l.contenders.filter((p) => p !== target);
        const draws = { ...l.draws }; delete draws[target];
        if (cs.length === 1) { r.draft.owned[l.iid] = cs[0]; return []; }
        if (cs.length === 0) return [];
        // 封筒の数が減るので、番号が範囲外の引きは引き直しにする
        for (const p of Object.keys(draws)) if (draws[p] >= cs.length) delete draws[p];
        return [{ ...l, contenders: cs, draws }];
      });
      if (r.draft.lotteries.length === 0) finishLottery(r, now, 0);
    }
  }
  delete r.votes[target];
  for (const v of Object.keys(r.votes)) if (r.votes[v] === target) delete r.votes[v];
  checkPhase(r, now);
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
