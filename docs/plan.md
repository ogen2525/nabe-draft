# 鍋ドラフト会議 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** スマホから参加して鍋の具材を同時指名・抽選し、投票で勝者を決める静的Webゲーム。

**Architecture:** ビルドなしの ES Modules。ゲームのルールは純粋関数（`js/logic.js`）に集め、部屋の状態は1つのJSONとしてバックエンドに置く。書き込みはすべて「部屋全体へのトランザクション」で行う。バックエンドは2種類で、本番用の Firebase RTDB と、テスト・ローカル確認用の `?local=1`（BroadcastChannel＋localStorage）がある。

**Tech Stack:** HTML/CSS/JS（ES2022 modules）、Firebase JS SDK v10（CDN: gstatic）、Node `node:test`、Playwright（プリインストール済み）。

**Spec:** `docs/design.md`

## Global Constraints
- 費用ゼロ：Firebase Spark ＋ GitHub Pages。ビルド工程なし。
- 人数は2〜8人、指名数の既定は5（1〜10で設定可）。部屋コードは4文字（紛らわしい文字 0/O/1/I を除いた英大文字＋数字）。
- 他人の入力（名前・具材・鍋名）は必ず textContent で表示する。innerHTML に入れない。
- スマホ縦画面が主。UI文言は日本語。
- 親（host）がいなくても進行する。親だけの権限は「設定変更」「開始」「スキップ」「もう一回」のみ。

## Review Focus
- 途中でリロードした → 同じ席で復帰する（e2e: Task 4）。
- 2人が同時に最後の指名を出し、両方が解決処理を走らせた → 解決は1回だけ反映される（logic: `applyResolution` が attempt 不一致なら何もしない）。
- 具材が足りない（人数×指名数 > 具材数）→ 開始できず理由を表示する（logic: `canStart`）。
- ドラフト中にスキップされた人がいる → その人を待たずに巡が進み、投票対象・投票者から外れる（logic テスト）。
- 開始後に新しい人がリンクを開いた → 「進行中のため参加できません」と出る（app、e2e で確認）。

## 部屋データ（`rooms/{code}`）
```
{ code, hostId, createdAt, phase: 'lobby'|'draft'|'naming'|'voting'|'result',
  settings: { picks: 5 },
  players: { [pid]: { name, joinedAt, skipped: false, potName: '', ready: false } },
  ingredients: { [iid]: { name, emoji, by: pid|null } },
  draft: { round: 1, attempt: 0, pending: { [pid]: iid }, owned: { [iid]: pid },
           reveal: { key: 'r-a', picks: {pid: iid}, contests: [{ iid, contenders:[pid], winner: pid }] } | null },
  votes: { [voterPid]: targetPid } }
```

---

### Task 1: ゲームロジック（純粋関数）

**Files:** Create `js/logic.js`, `js/ingredients.js`, `test/logic.test.js`, `package.json`（`"type":"module"`, `"test":"node --test test/"`）

**Interfaces (Produces, all from `js/logic.js`):**
- `genRoomCode(rand=Math.random): string`
- `seededRandom(seedStr: string): () => number` — 文字列ハッシュ→mulberry32
- `newRoom(code, hostId, hostName, presets): Room`（`presets` は `js/ingredients.js` の `PRESETS: {name, emoji}[]`、約40種）
- `activePlayers(room): pid[]`（skipped 以外、joinedAt 順）
- `ownedBy(room, pid): iid[]`
- `needsPick(room): pid[]` — active かつ所持数 < round
- `canStart(room): {ok: boolean, reason?: string}` — 2〜8人で、具材数 ≥ 人数×picks
- `startDraft(room): Room` / `submitPick(room, pid, iid): Room`（取得済み具材や対象外の人は無変更）
- `readyToResolve(room): boolean` — needsPick 全員の pending がそろっている
- `resolve(room): Room` — attempt を確定させ、重複は `seededRandom(code+'-'+round+'-'+attempt+'-'+iid)` で contenders（pid 昇順）から勝者を決める。reveal を記録し、pending をクリアして attempt++。全員の所持数が round に達したら round++, attempt=0。round > picks なら phase='naming'。
- `applyResolution(room, expectedKey: string): Room` — `${round}-${attempt}` が expectedKey と一致し、readyToResolve のときだけ resolve。それ以外はそのまま返す。
- `setPotName(room,pid,name)`, `setReady(room,pid)` — 全 active が ready なら phase='voting'
- `castVote(room, voter, target)` — 自分宛と非 active 宛は無視。全 active が投票したら phase='result'
- `tally(room): {pid, votes, rank}[]` — 得票の降順、同票は同順位
- `skipPlayer(room, pid)` — skipped=true にし、pending と votes の該当分を消したうえで遷移条件を再評価する
- `rematch(room): Room` — players（skipped 解除、potName/ready 初期化）と ingredients を残し、draft/votes を消して phase='lobby'
- `addIngredient(room, pid, name, emoji='🍲')` — lobby のみ、名前を trim して1〜20文字、重複名は無視

- [ ] **Step 1:** テストを書く：`genRoomCode` が `/^[A-HJ-NP-Z2-9]{4}$/`、`seededRandom('x')` が決定的、重複なしの1巡で全員が獲得、2人重複で片方が勝ち（同シードで再実行しても同じ勝者）、敗者だけが `needsPick` に残る、`applyResolution` を同じ key で2回呼んでも1回分しか進まない、`canStart` が具材不足で ok:false、skip で巡が進む、自分への投票は無視、全員投票で 'result'、`tally` の同票、`rematch` で owned が空、`addIngredient` は lobby 以外で無変更。
- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** 実装する（すべてイミュータブル。`structuredClone` してから返す）
- [ ] **Step 4:** `npm test` → PASS
- [ ] **Step 5:** commit

### Task 2: バックエンド

**Files:** Create `js/backend.js`, `js/config.js`（`export const firebaseConfig = null;` とプレースホルダーのコメント）

**Interfaces (Produces):** `getBackend(): Promise<Backend>` — URL に `?local=1` がある、または `firebaseConfig` が null なら local を返す。
`Backend = { subscribe(code, cb: (room|null)=>void): () => void, transact(code, fn: (room|null)=>Room|null|undefined): Promise<Room|null> }`
- firebase：`runTransaction(ref(db,'rooms/'+code), fn)`。初回はローカルキャッシュが null で呼ばれうるので、呼び出し側の fn は「null なら null を返す」（作成時のみ新しい部屋を返す）。undefined を返すと中止。
- local：localStorage キー `nabe:room:CODE` に保存し、BroadcastChannel `nabe` で通知。transact は同期的に読む→fn→書く→通知する。
- `database.rules.json`：`rooms/$code` の read/write を true、ルートは false。

- [ ] **Step 1:** local バックエンドを Task 4 の e2e で検証する（ここでは単体テストを書かない。ブラウザAPI依存のため）。Firebase は実機確認をユーザーに依頼する。
- [ ] **Step 2:** commit

### Task 3: 画面

**Files:** Create `index.html`, `css/style.css`, `js/app.js`

**Consumes:** Task 1・2 の全関数。

- pid は localStorage `nabe:pid`（なければ `crypto.randomUUID()`）、名前は `nabe:name`。
- ルーティングは `location.hash = '#CODE'`。subscribe で受けた room を `render(room)` が phase ごとに描画する。
- 画面：トップ（部屋を作る／コードで入る）、ロビー（招待リンクのコピー・参加者・具材一覧と追加・親のみ指名数設定と開始ボタン、canStart の理由を表示）、ドラフト（第N巡、自分の獲得具材、残り具材グリッド、指名→「待機中（x/y人）」、全員の指名状況はチェックのみ）、公開演出（`draft.reveal.key` が変わったら全員の指名を一斉に表示。contests はくじ箱が回る演出を約2秒→勝者を表示）、命名、投票、結果（順位と鍋カード、親に「もう一回」）。
- 指名後に `readyToResolve` になった端末は `applyResolution(room, key)` を transact する（どの端末でもよい）。
- 親はロビー以外でも参加者一覧から「スキップ」できる。
- 開始後に未参加の pid が開いたら「進行中のため参加できません」と表示する。
- 雰囲気：生成り色の背景、土鍋の茶、湯気、明朝系の見出し。

- [ ] **Step 1:** 実装する
- [ ] **Step 2:** `python3 -m http.server` で `?local=1` を開き、手動で一通り遊べることを確認する
- [ ] **Step 3:** commit

### Task 4: E2E テスト

**Files:** Create `test/e2e.mjs`（Playwright。1つの browser context に3ページ。BroadcastChannel/localStorage を共有させるため、pid は各ページで sessionStorage 上書きの `?pid=` クエリで分ける → app.js は `?pid=` があれば優先する）

- [ ] **Step 1:** シナリオ：A が部屋を作り、B・C が参加。オリジナル具材を追加、指名数を2にして開始。1巡目で A・B が同じ具材を指名 → 抽選後に敗者が再指名。2巡目の途中で C をリロード → 同じ席に復帰。命名 → 投票（自分の鍋は選べない）→ 結果に3つの鍋。D が参加しようとしたら拒否される。各段階でスクショ（scale 1）。
- [ ] **Step 2:** `node test/e2e.mjs` → 全アサーション PASS
- [ ] **Step 3:** commit

### Task 5: 公開手順

**Files:** Create `README.md`（Firebase プロジェクト作成 → Realtime Database 作成 → ルール貼り付け → Webアプリ登録 → `js/config.js` に貼る → GitHub リポジトリ作成 → Pages 有効化。Spark のままでよいことを明記）、`database.rules.json`

- [ ] **Step 1:** 書く、commit

---
## 追加タスク（写真）

### Task 6: 定番具材の写真
**Files:** Create `tools/fetch-photos.mjs`（開発用。Commons API で候補を検索し、ライセンスで絞り込んで、320px のサムネイルを `img/ingredients/pNN.jpg` に保存）、`js/photos.js`（`PRESET_PHOTOS: { [name]: { src, author, license, page } }`）、`credits.html`
- [ ] 候補を集め、コンタクトシートを目視で確認し、ふさわしくないものを差し替える
- [ ] 画面の具材カードとチップで、写真があれば `<img>`、なければ絵文字を表示する
- [ ] E2E が通ることを確認し、写真入りのスクショを目視で確認する

### Task 7: オリジナル具材の写真アップロード
**Interfaces:** `Backend.setPhoto(code, iid, dataUrl): Promise<void>`、`Backend.subscribePhotos(code, cb: (map)=>void): () => void`。`js/image.js` に `resizeToDataUrl(file, size=240, quality=0.72): Promise<string>`（中央を正方形に切り抜いて JPEG にする）
- [ ] ロビーの追加フォームに「📷 写真」（`<input type=file accept=image/* capture=environment>`）を付け、プレビューを出す。追加後、その具材の iid に写真を保存する
- [ ] ルールに `photos/$code/$iid` を追加する
- [ ] E2E：画像ファイルを付けて追加すると、ほかのページに `<img>` が表示される
