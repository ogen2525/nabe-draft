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
  assert.deepEqual(r.draft.reveal.contests, []);
});

test('conflict: deterministic lottery, loser re-picks', () => {
  let r = roomWith(['A', 'B', 'C']);
  const ids = iids(r);
  r = L.submitPick(r, 'A', ids[0]); r = L.submitPick(r, 'B', ids[0]); r = L.submitPick(r, 'C', ids[2]);
  const r1 = L.applyResolution(r, '1-0');
  const r2 = L.applyResolution(r, '1-0');
  assert.deepEqual(r1, r2);
  const c = r1.draft.reveal.contests[0];
  assert.equal(c.iid, ids[0]); assert.deepEqual(c.contenders, ['A', 'B']);
  const loser = c.winner === 'A' ? 'B' : 'A';
  assert.deepEqual(L.needsPick(r1), [loser]);
  assert.equal(r1.draft.round, 1); assert.equal(r1.draft.attempt, 1);
  // cannot pick an owned ingredient
  assert.deepEqual(L.submitPick(r1, loser, ids[0]), r1);
  // non-needing player cannot pick
  assert.deepEqual(L.submitPick(r1, 'C', ids[5]), r1);
});

test('applyResolution twice with same key applies once', () => {
  let r = roomWith(['A', 'B']);
  const ids = iids(r);
  r = L.submitPick(r, 'A', ids[0]); r = L.submitPick(r, 'B', ids[1]);
  r = L.applyResolution(r, '1-0');
  const again = L.applyResolution(r, '1-0');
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
    players: { A: { name: 'A', joinedAt: 1 } }, draft: { round: 1, attempt: 0, reveal: { key: '1-0', contests: { 0: { iid: 'x', winner: 'A', contenders: { 0: 'A' } } } } } });
  assert.deepEqual(r.ingredients, {}); assert.deepEqual(r.votes, {});
  assert.deepEqual(r.draft.pending, {}); assert.deepEqual(r.draft.owned, {});
  assert.equal(r.players.A.skipped, false); assert.equal(r.players.A.potName, '');
  assert.ok(Array.isArray(r.draft.reveal.contests));
  assert.deepEqual(r.draft.reveal.contests[0].contenders, ['A']);
  assert.deepEqual(r.draft.reveal.picks, {});
  assert.equal(L.normalize(null), null);
});
