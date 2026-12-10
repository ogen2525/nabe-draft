import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../js/logic.js';
import { PRESETS } from '../js/ingredients.js';

function iids(room) { return Object.keys(room.ingredients); }
function roomWith(names, picks = 2) {
  let r = L.newRoom('ABCD', names[0], names[0], PRESETS, 1000);
  for (const n of names.slice(1)) r = L.joinRoom(r, n, n, 1000 + names.indexOf(n));
  r = L.setPicks(r, names[0], picks);
  return L.startDraft(r);
}

test('genRoomCode format', () => {
  for (let i = 0; i < 50; i++) assert.match(L.genRoomCode(), /^[A-HJ-NP-Z2-9]{4}$/);
});

test('seededRandom is deterministic', () => {
  const a = L.seededRandom('x'), b = L.seededRandom('x');
  assert.equal(a(), b()); assert.equal(a(), b());
  assert.notEqual(L.seededRandom('y')(), L.seededRandom('x')());
});

test('presets have ~40 items with unique names', () => {
  assert.ok(PRESETS.length >= 35);
  assert.equal(new Set(PRESETS.map(p => p.name)).size, PRESETS.length);
});

test('round without conflicts gives everyone their pick', () => {
  let r = roomWith(['A', 'B', 'C']);
  const ids = iids(r);
  assert.equal(r.phase, 'draft');
  r = L.submitPick(r, 'A', ids[0]); r = L.submitPick(r, 'B', ids[1]);
  assert.equal(L.readyToResolve(r), false);
  r = L.submitPick(r, 'C', ids[2]);
  assert.equal(L.readyToResolve(r), true);
  r = L.applyResolution(r, '1-0');
  assert.deepEqual(L.ownedBy(r, 'A'), [ids[0]]);
  assert.equal(r.draft.round, 2); assert.equal(r.draft.attempt, 0);
  assert.equal(r.draft.reveal.key, '1-0');
  assert.deepEqual(r.draft.reveal.conflicts, []);
  assert.equal(r.draft.stage, 'pick');
});

test('conflict: goes to lottery, contenders draw envelopes, deterministic winner', () => {
  let r = roomWith(['A', 'B', 'C']);
  const ids = iids(r);
  r = L.submitPick(r, 'A', ids[0]); r = L.submitPick(r, 'B', ids[0]); r = L.submitPick(r, 'C', ids[2]);
  r = L.applyResolution(r, '1-0', 5000);
  assert.equal(r.draft.stage, 'lottery');
  assert.deepEqual(r.draft.reveal.conflicts, [{ iid: ids[0], contenders: ['A', 'B'] }]);
  assert.equal(r.draft.owned[ids[0]], undefined);
  assert.equal(r.draft.owned[ids[2]], 'C');
  assert.deepEqual(L.needsPick(r), []);
  // 封筒の制約
  assert.deepEqual(L.drawEnvelope(r, 'C', 0, 0), r, 'non-contender cannot draw');
  assert.deepEqual(L.drawEnvelope(r, 'A', 0, 2), r, 'out of range');
  r = L.drawEnvelope(r, 'A', 0, 1);
  assert.deepEqual(L.drawEnvelope(r, 'B', 0, 1), r, 'envelope already taken');
  assert.deepEqual(L.drawEnvelope(r, 'A', 0, 0), r, 'cannot draw twice');
  assert.equal(L.lotteryReady(r), false);
  assert.deepEqual(L.applyLottery(r, '1-0', 6000), r, 'not ready, not overdue');
  r = L.drawEnvelope(r, 'B', 0, 0);
  assert.equal(L.lotteryReady(r), true);
  const r1 = L.applyLottery(r, '1-0', 7000);
  const r2 = L.applyLottery(r, '1-0', 7000);
  assert.deepEqual(r1, r2);
  const c = r1.draft.result.contests[0];
  assert.equal(c.winner, ['B', 'A'][c.winEnv]);
  assert.equal(r1.draft.owned[ids[0]], c.winner);
  const loser = c.winner === 'A' ? 'B' : 'A';
  assert.equal(r1.draft.stage, 'pick');
  assert.deepEqual(L.needsPick(r1), [loser]);
  assert.equal(r1.draft.round, 1); assert.equal(r1.draft.attempt, 1);
  assert.equal(r1.draft.deadline, 7000 + L.LOTTERY_SHOW_MS + 60000);
  assert.deepEqual(L.submitPick(r1, loser, ids[0]), r1, 'taken item');
  assert.deepEqual(L.submitPick(r1, 'C', ids[5]), r1, 'C already has this round');
  assert.deepEqual(L.applyLottery(r1, '1-0', 8000), r1, 'stale key');
});

test('time limit: deadline, auto pick on timeout, no limit when 0', () => {
  let r = L.newRoom('ABCD', 'A', 'A', PRESETS, 0);
  r = L.joinRoom(r, 'B', 'B', 1);
  assert.equal(r.settings.timeLimit, 60);
  assert.deepEqual(L.setTimeLimit(r, 'B', 30), r, 'host only');
  assert.deepEqual(L.setTimeLimit(r, 'A', 45), r, 'allowed values only');
  r = L.setTimeLimit(r, 'A', 30);
  r = L.startDraft(r, 'A', 1000);
  assert.equal(r.draft.deadline, 31000);
  const ids = iids(r);
  r = L.submitPick(r, 'A', ids[0]);
  assert.deepEqual(L.applyResolution(r, '1-0', 30999), r, 'before deadline');
  assert.equal(L.isOverdue(r, 31000), true);
  const t = L.applyResolution(r, '1-0', 31000);
  assert.deepEqual(t.draft.reveal.auto, { B: true });
  assert.ok(t.draft.reveal.picks.B && t.draft.reveal.picks.B !== ids[0] || t.draft.stage === 'lottery');
  assert.deepEqual(L.applyResolution(r, '1-0', 31000), t, 'auto pick deterministic');
  if (t.draft.stage === 'pick') assert.equal(t.draft.deadline, 31000 + L.revealMs(2, false) + 30000);
  // 無制限
  let u = L.setTimeLimit(L.joinRoom(L.newRoom('ABCD', 'A', 'A', PRESETS, 0), 'B', 'B', 1), 'A', 0);
  u = L.startDraft(u, 'A', 1000);
  assert.equal(u.draft.deadline, 0);
  assert.equal(L.isOverdue(u, 1e15), false);
});

test('lottery timeout auto-draws remaining envelopes', () => {
  let r = roomWith(['A', 'B', 'C']);
  const ids = iids(r);
  for (const p of ['A', 'B', 'C']) r = L.submitPick(r, p, ids[3]);
  r = L.applyResolution(r, '1-0', 1000);
  assert.equal(r.draft.lotteries[0].contenders.length, 3);
  assert.equal(r.draft.deadline, 1000 + L.revealMs(3, true) + L.LOTTERY_LIMIT * 1000);
  r = L.drawEnvelope(r, 'B', 0, 0);
  const t = L.applyLottery(r, '1-0', r.draft.deadline);
  const c = t.draft.result.contests[0];
  assert.equal(new Set(Object.values(c.draws)).size, 3);
  assert.equal(c.draws.B, 0);
  assert.deepEqual(L.needsPick(t).sort(), ['A', 'B', 'C'].filter((p) => p !== c.winner));
});

test('skip during lottery gives item to the remaining contender', () => {
  let r = roomWith(['A', 'B', 'C'], 1);
  const ids = iids(r);
  r = L.submitPick(r, 'A', ids[0]); r = L.submitPick(r, 'B', ids[0]); r = L.submitPick(r, 'C', ids[1]);
  r = L.applyResolution(r, '1-0', 1000);
  r = L.skipPlayer(r, 'A', 'B', 2000);
  assert.equal(r.draft.owned[ids[0]], 'A');
  assert.equal(r.phase, 'naming');
});

test('applyResolution twice with same key applies once', () => {
  let r = roomWith(['A', 'B']);
  const ids = iids(r);
  r = L.submitPick(r, 'A', ids[0]); r = L.submitPick(r, 'B', ids[1]);
  r = L.applyResolution(r, '1-0', 1000);
  const again = L.applyResolution(r, '1-0', 1e15);
  assert.deepEqual(again, r);
});

test('draft ends in naming after last round', () => {
  let r = roomWith(['A', 'B'], 1);
  const ids = iids(r);
  r = L.submitPick(r, 'A', ids[0]); r = L.submitPick(r, 'B', ids[1]);
  r = L.applyResolution(r, '1-0');
  assert.equal(r.phase, 'naming');
});

test('canStart checks player count and ingredient count', () => {
  let r = L.newRoom('ABCD', 'A', 'A', PRESETS, 1);
  assert.equal(L.canStart(r).ok, false);
  r = L.joinRoom(r, 'B', 'B', 2);
  assert.equal(L.canStart(r).ok, true);
  const few = L.newRoom('ABCD', 'A', 'A', PRESETS.slice(0, 3), 1);
  const few2 = L.setPicks(L.joinRoom(few, 'B', 'B', 2), 'A', 2);
  const res = L.canStart(few2);
  assert.equal(res.ok, false); assert.match(res.reason, /具材/);
  assert.equal(L.startDraft(few2).phase, 'lobby');
});

test('joinRoom: max 8, not after start, idempotent', () => {
  let r = L.newRoom('ABCD', 'p0', 'p0', PRESETS, 0);
  for (let i = 1; i < 10; i++) r = L.joinRoom(r, 'p' + i, 'n' + i, i);
  assert.equal(Object.keys(r.players).length, 8);
  r = L.joinRoom(r, 'p1', 'renamed', 99);
  assert.equal(r.players.p1.name, 'renamed');
  const s = roomWith(['A', 'B']);
  assert.deepEqual(L.joinRoom(s, 'Z', 'Z', 5), s);
});

test('skip during draft lets round proceed; skipped excluded from votes', () => {
  let r = roomWith(['A', 'B', 'C'], 1);
  const ids = iids(r);
  r = L.submitPick(r, 'A', ids[0]); r = L.submitPick(r, 'B', ids[1]);
  r = L.skipPlayer(r, 'A', 'C');
  assert.equal(L.readyToResolve(r), true);
  r = L.applyResolution(r, '1-0');
  assert.equal(r.phase, 'naming');
  r = L.setReady(L.setPotName(r, 'A', 'Aの鍋'), 'A');
  assert.equal(r.phase, 'naming');
  r = L.setReady(r, 'B');
  assert.equal(r.phase, 'voting');
  assert.deepEqual(L.castVote(r, 'A', 'C'), r);
  r = L.castVote(r, 'A', 'B');
  r = L.castVote(r, 'B', 'A');
  assert.equal(r.phase, 'result');
});

test('only host can skip, set picks, rematch', () => {
  const r = roomWith(['A', 'B', 'C']);
  assert.deepEqual(L.skipPlayer(r, 'B', 'C'), r);
});

test('voting: self vote ignored, all voted -> result, tally with ties', () => {
  let r = roomWith(['A', 'B', 'C'], 1);
  const ids = iids(r);
  r = L.submitPick(r, 'A', ids[0]); r = L.submitPick(r, 'B', ids[1]); r = L.submitPick(r, 'C', ids[2]);
  r = L.applyResolution(r, '1-0');
  for (const p of ['A', 'B', 'C']) r = L.setReady(r, p);
  assert.equal(r.phase, 'voting');
  assert.deepEqual(L.castVote(r, 'A', 'A'), r);
  r = L.castVote(r, 'A', 'B'); r = L.castVote(r, 'B', 'A');
  assert.equal(r.phase, 'voting');
  r = L.castVote(r, 'C', 'A');
  assert.equal(r.phase, 'result');
  const t = L.tally(r);
  assert.deepEqual(t.map(x => [x.pid, x.votes, x.rank]), [['A', 2, 1], ['B', 1, 2], ['C', 0, 3]]);
  r.votes = { A: 'B', B: 'A' }; delete r.votes.C;
  const t2 = L.tally(r);
  assert.equal(t2[0].rank, 1); assert.equal(t2[1].rank, 1); assert.equal(t2[2].rank, 3);
});

test('rematch keeps players and ingredients, clears draft', () => {
  let r = roomWith(['A', 'B'], 1);
  const ids = iids(r);
  r = L.submitPick(r, 'A', ids[0]); r = L.submitPick(r, 'B', ids[1]);
  r = L.applyResolution(r, '1-0');
  assert.deepEqual(L.rematch(r, 'A'), r); // naming中は不可
  r = L.setReady(L.setReady(r, 'A'), 'B');
  r = L.castVote(L.castVote(r, 'A', 'B'), 'B', 'A');
  assert.deepEqual(L.rematch(r, 'B'), r); // ホスト以外は不可
  r = L.rematch(r, 'A');
  assert.equal(r.phase, 'lobby');
  assert.deepEqual(L.ownedBy(r, 'A'), []);
  assert.equal(Object.keys(r.players).length, 2);
  assert.equal(iids(r).length, PRESETS.length);
});

test('addIngredient: lobby only, trims, length, dedupe', () => {
  let r = L.newRoom('ABCD', 'A', 'A', PRESETS, 1);
  const n = iids(r).length;
  r = L.addIngredient(r, 'A', '  チョコ  ', '🍫');
  assert.equal(iids(r).length, n + 1);
  assert.ok(Object.values(r.ingredients).some(i => i.name === 'チョコ' && i.by === 'A'));
  assert.equal(iids(L.addIngredient(r, 'A', 'チョコ')).length, n + 1);
  assert.equal(iids(L.addIngredient(r, 'A', '   ')).length, n + 1);
  assert.equal(iids(L.addIngredient(r, 'A', 'あ'.repeat(21))).length, n + 1);
  const s = roomWith(['A', 'B']);
  assert.deepEqual(L.addIngredient(s, 'A', 'X'), s);
});

test('normalize fills keys Firebase drops', () => {
  const r = L.normalize({ code: 'ABCD', hostId: 'A', phase: 'draft', createdAt: 1, settings: { picks: 2 },
    players: { A: { name: 'A', joinedAt: 1 } }, draft: { round: 1, attempt: 0, lotteries: { 0: { iid: 'x', contenders: { 0: 'A', 1: 'B' } } }, reveal: { key: '1-0', conflicts: { 0: { iid: 'x', contenders: { 0: 'A' } } } } } });
  assert.deepEqual(r.ingredients, {}); assert.deepEqual(r.votes, {});
  assert.deepEqual(r.draft.pending, {}); assert.deepEqual(r.draft.owned, {});
  assert.equal(r.players.A.skipped, false); assert.equal(r.players.A.potName, '');
  assert.ok(Array.isArray(r.draft.reveal.conflicts));
  assert.deepEqual(r.draft.reveal.conflicts[0].contenders, ['A']);
  assert.deepEqual(r.draft.reveal.picks, {});
  assert.deepEqual(r.draft.lotteries[0].contenders, ['A', 'B']);
  assert.deepEqual(r.draft.lotteries[0].draws, {});
  assert.equal(r.draft.stage, 'pick'); assert.equal(r.draft.deadline, 0); assert.equal(r.draft.result, null);
  assert.equal(r.settings.timeLimit, 60);
  assert.equal(L.normalize(null), null);
});

test('quota: 種類ごとの指名数', () => {
  let r = L.newRoom('ABCD', 'A', 'A', PRESETS, 1);
  r = L.joinRoom(r, 'B', 'B', 2);
  assert.equal(r.ingredients.p00.cat, 'yasai');
  assert.deepEqual(L.setQuota(r, 'B', L.DEFAULT_QUOTA), r, 'host only');
  assert.deepEqual(L.setQuota(r, 'A', { yasai: 6, niku: 0, sonota: 0 }), r, 'max 5 per cat');
  assert.deepEqual(L.setQuota(r, 'A', { yasai: 0, niku: 0, sonota: 0 }), r, 'sum >= 1');
  r = L.setQuota(r, 'A', { yasai: 1, niku: 1, sonota: 0 });
  assert.equal(r.settings.picks, 2);
  assert.deepEqual(L.setPicks(r, 'A', 4), r, 'picks follows quota');
  r = L.startDraft(r, 'A', 1000);
  const veg = Object.keys(r.ingredients).filter((i) => L.catOf(r, i) === 'yasai');
  const meat = Object.keys(r.ingredients).filter((i) => L.catOf(r, i) === 'niku');
  r = L.submitPick(r, 'A', veg[0]); r = L.submitPick(r, 'B', veg[1]);
  r = L.applyResolution(r, '1-0', 2000);
  assert.equal(r.draft.round, 2);
  // 野菜はもう取れない
  assert.equal(L.submitPick(r, 'A', veg[2]).draft.pending.A, undefined);
  assert.ok(L.availableFor(r, 'A').every((i) => L.catOf(r, i) === 'niku'));
  assert.deepEqual(L.remainingQuota(r, 'A'), { yasai: 0, niku: 1, sonota: 0 });
  // 時間切れのおまかせ指名も残りの種類から
  r = L.submitPick(r, 'B', meat[0]);
  r = L.applyResolution(r, '2-0', r.draft.deadline + 1);
  assert.ok(r.draft.reveal.auto.A);
  assert.equal(L.catOf(r, r.draft.reveal.picks.A), 'niku');
  assert.equal(r.phase, 'naming');
});

test('quota: 種類ごとに具材が足りないと開始できない', () => {
  let r = L.newRoom('ABCD', 'A', 'A', PRESETS, 1);
  r = L.joinRoom(r, 'B', 'B', 2);
  r = L.setQuota(r, 'A', { yasai: 0, niku: 5, sonota: 5 });
  assert.equal(L.canStart(r).ok, true); // 肉魚14 >= 10
  for (const id of ['C', 'D']) r = L.joinRoom(r, id, id, 3);
  assert.equal(L.canStart(r).ok, false); // 4人×5 = 20 > 14
  assert.match(L.canStart(r).reason, /肉・魚介/);
  r = L.addIngredient(r, 'A', 'ちくわぶ', '🍢', 'niku');
  assert.equal(r.ingredients.c1.cat, 'niku');
  assert.equal(L.addIngredient(r, 'A', 'X', '🍢', 'bad').ingredients.c2.cat, 'sonota');
});

test('quota: normalize は旧データを補う', () => {
  const r = L.normalize({ code: 'ABCD', settings: { picks: 3 }, players: {}, ingredients: { p00: { name: 'x', emoji: 'y' } } });
  assert.equal(r.settings.quota, null);
  assert.equal(r.ingredients.p00.cat, 'sonota');
});
