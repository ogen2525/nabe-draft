// ローカルお試しモードで3人が1ゲームを通す E2E テスト。実行: node test/e2e.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8765;
const shots = path.join(root, 'test/shots');
mkdirSync(shots, { recursive: true });
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
// MODE=firebase で Firebase エミュレーター（127.0.0.1:9000）を使う。既定はローカルお試しモード
const FIREBASE = process.env.MODE === 'firebase';
const base = `http://127.0.0.1:${PORT}/?${FIREBASE ? '' : 'local=1&'}pid=`;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
if (FIREBASE) {
  await ctx.route('**/js/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body:
    'export const firebaseConfig = { apiKey: "demo", projectId: "demo-nabe", appId: "demo", databaseURL: "http://127.0.0.1:9000?ns=demo-nabe-default-rtdb" };' }));
}
const errors = [];
async function open(pid, hash = '') {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${pid}: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|ERR_TUNNEL|net::ERR/.test(m.text())) errors.push(`${pid}: ${m.text()}`); if (/FIREBASE WARNING/.test(m.text())) errors.push(`${pid}: ${m.text()}`); });
  await p.goto(base + pid + hash);
  return p;
}
const shot = (p, name) => p.screenshot({ path: path.join(shots, name + '.png'), fullPage: true });
async function pick(p, name) {
  await p.locator('button.ing', { hasText: name }).click();
  await p.locator('.dock button.primary', { hasText: '指名する' }).click();
}
// 演出は自動で閉じるが、テストでは「閉じる」で飛ばす（間に合わなければ自動で閉じるのを待つ）
async function closeReveal(p, text) {
  await p.locator('#overlay .stage').waitFor({ state: 'visible', timeout: 15000 });
  if (text) await p.locator('#overlay').getByText(text).first().waitFor({ timeout: 15000 });
  await p.locator('#overlay .skip').click({ timeout: 2000 }).catch(() => {});
  await p.locator('#overlay').waitFor({ state: 'hidden', timeout: 15000 });
}

try {
  // ロビー
  const A = await open('A');
  await A.locator('#nm').fill('たろう');
  await A.getByRole('button', { name: '部屋を作る' }).click();
  await A.waitForFunction(() => location.hash.length === 5);
  const code = (await A.evaluate(() => location.hash));
  console.log('room', code);
  const B = await open('B', code);
  await B.getByLabel('ニックネーム').fill('はなこ');
  await B.getByRole('button', { name: '参加する' }).click();
  const C = await open('C', code);
  await C.getByLabel('ニックネーム').fill('<b>じろう</b>');
  await C.getByRole('button', { name: '参加する' }).click();
  await A.getByText('参加者（3/8）').waitFor();
  assert.equal(await A.locator('b', { hasText: 'じろう' }).count(), 0, 'name must not be rendered as HTML');
  await A.getByText('<b>じろう</b>').waitFor();

  await B.getByLabel('写真を付ける').setInputFiles(path.join(root, 'test/fixtures/photo.png'));
  await B.locator('button.photo-pick img').waitFor();
  await B.getByLabel('追加する具材').fill('チョコ');
  await B.getByRole('button', { name: '追加', exact: true }).click();
  await A.getByText('チョコ').first().waitFor();
  await A.locator('.chip:has-text("チョコ") img[src^="data:image/jpeg;base64,"]').waitFor();
  for (let i = 0; i < 3; i++) { await A.getByRole('button', { name: '減らす' }).click(); await A.waitForTimeout(80); }
  await B.getByText('2個').waitFor();
  await A.getByRole('group', { name: '指名の制限時間' }).getByRole('button', { name: '30秒' }).click();
  await B.getByText('30秒').waitFor();
  await shot(A, '1-lobby');
  await A.getByRole('button', { name: 'ドラフト会議を始める' }).click();

  // 第1巡：A と B が白菜でかぶる
  for (const p of [A, B, C]) await p.getByText('第1巡 / 全2巡').waitFor();
  await pick(A, '白菜'); await pick(B, '白菜');
  await shot(A, '2-draft');
  await A.locator('.timer').waitFor();
  await pick(C, 'チョコ');
  // A は発表演出を最後まで見る（1人ずつ発表 → 重複して抽選へ）
  await A.locator('.st-who', { hasText: 'たろう' }).waitFor({ timeout: 8000 });
  await shot(A, '3-reveal');
  await A.locator('.st-list .dup-tag').first().waitFor({ timeout: 15000 });
  await shot(A, '3b-reveal-summary');
  await A.locator('#overlay').waitFor({ state: 'hidden', timeout: 8000 });
  for (const p of [B, C]) await p.locator('#overlay').waitFor({ state: 'hidden', timeout: 10000 });
  // くじ引き：A と B が封筒を選ぶ。C は見ているだけ
  for (const p of [A, B, C]) await p.locator('.envelope').first().waitFor();
  assert.equal(await C.locator('button.envelope:not([disabled])').count(), 0, 'non-contender cannot draw');
  await A.locator('button.envelope:not([disabled])').first().click();
  await B.locator('button.envelope', { hasText: 'たろう' }).waitFor();
  await shot(B, '3c-envelopes');
  await B.locator('button.envelope:not([disabled])').first().click();
  await A.locator('.countdown').waitFor();
  await A.locator('.envelope.open.win').waitFor({ timeout: 8000 });
  await shot(A, '3d-lottery-open');
  for (const p of [A, B, C]) await p.locator('#overlay').waitFor({ state: 'hidden', timeout: 10000 });
  const aLost = await A.getByText('抽選に外れました').count();
  const bLost = await B.getByText('抽選に外れました').count();
  assert.equal(aLost + bLost, 1, 'exactly one loser');
  assert.equal(await C.getByText('他の人の再指名を待っています').count(), 1);
  const loser = aLost ? A : B;
  assert.equal(await loser.locator('button.ing', { hasText: '白菜' }).count(), 0, 'taken item not pickable');
  await pick(loser, '豚バラ');
  for (const p of [A, B, C]) await closeReveal(p);

  // 第2巡：途中で C がリロード
  for (const p of [A, B, C]) await p.getByText('第2巡 / 全2巡').waitFor();
  await pick(A, 'えび'); await pick(B, 'かに');
  await C.reload();
  await C.getByText('第2巡 / 全2巡').waitFor();
  assert.equal(await C.locator('.nabe .chip', { hasText: 'チョコ' }).count(), 1, 'C keeps seat after reload');
  // C は選ばずに時間切れ → おまかせ指名
  await C.locator('.timer.hurry').waitFor({ timeout: 40000 });
  await closeReveal(A, 'おまかせ指名');
  await closeReveal(B); await closeReveal(C);

  // 命名
  for (const [p, n] of [[A, 'たろう鍋'], [B, 'はなこ鍋'], [C, '']]) {
    await p.getByLabel('鍋の名前').fill(n);
    await p.getByRole('button', { name: 'この名前で決定' }).click();
  }
  // 投票
  await A.getByText('食べたい鍋に投票').waitFor();
  await shot(A, '4-voting');
  assert.equal(await A.locator('button.pot-card', { hasText: 'たろう鍋' }).count(), 0, 'cannot vote own pot');
  await A.locator('button.pot-card', { hasText: 'はなこ鍋' }).click();
  await B.locator('button.pot-card', { hasText: 'たろう鍋' }).click();
  await C.locator('button.pot-card', { hasText: 'たろう鍋' }).click();
  for (const p of [A, B, C]) await p.getByText('結果発表').waitFor();
  assert.equal(await A.locator('.winner h2').textContent(), 'たろう鍋');
  assert.equal(await A.locator('.rank').count(), 3);
  await C.getByText('<b>じろう</b>の鍋').first().waitFor();
  await shot(A, '5-result');

  // 開始後の新規参加は拒否 → もう一回でロビーへ
  const D = await open('D', code);
  await D.getByText('このゲームは進行中のため参加できません').waitFor();
  await A.getByRole('button', { name: '同じメンバーでもう一回' }).click();
  await B.getByText('ホストが開始するのを待っています').waitFor();
  await D.getByRole('button', { name: '参加する' }).waitFor();

  // 種類ごとの指名数：ホストが設定すると全員に見え、指名画面が種類ごとに分かれる
  await A.getByLabel('種類ごとに指名数を決める').check();
  await B.locator('.quota').getByText('肉・魚介').waitFor();
  await A.getByRole('button', { name: '豆腐・練り物・ほかを減らす' }).click();
  await B.getByText('計4個').waitFor();
  await A.getByRole('button', { name: 'ドラフト会議を始める' }).click();
  await B.getByText('第1巡 / 全4巡').waitFor();
  await B.locator('.cat-head', { hasText: '野菜・きのこ（あと2個）' }).waitFor();
  assert.equal(await B.locator('.cat-head', { hasText: '豆腐' }).count(), 0, 'category with 0 quota hidden');
  await shot(B, '6-quota-draft');
  await pick(A, '白菜'); await pick(B, 'えのき'); await pick(C, '牛肉');
  await A.locator('.cat-head', { hasText: '野菜・きのこ（あと1個）' }).waitFor({ timeout: 20000 });

  assert.deepEqual(errors, []);
  console.log('E2E PASS');
} catch (e) {
  console.error('E2E FAIL', e);
  console.error(errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
}
