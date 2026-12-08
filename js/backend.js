// 部屋データの保存先。Firebase Realtime Database か、ローカルお試しモード（同じブラウザ内のタブ間）。
// Backend = { kind, subscribe(code, cb) -> unsubscribe, transact(code, fn) -> Promise<room|null> }
// fn は normalize 済みの room（なければ null）を受け取り、新しい room / null / undefined(中止) を返す。
import { firebaseConfig } from './config.js';
import { normalize } from './logic.js';

const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';

export async function getBackend() {
  const local = new URLSearchParams(location.search).has('local') || !firebaseConfig;
  return local ? localBackend() : firebaseBackend();
}

// Firebase と同じく、null と空オブジェクトを保存しない
function strip(v) {
  if (Array.isArray(v)) { const a = v.map(strip).filter((x) => x !== undefined); return a.length ? a : undefined; }
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) { const s = strip(x); if (s !== undefined) o[k] = s; }
    return Object.keys(o).length ? o : undefined;
  }
  return v === null ? undefined : v;
}

function localBackend() {
  const ch = new BroadcastChannel('nabe');
  const subs = new Map();
  const key = (code) => 'nabe:room:' + code;
  const read = (code) => { const s = localStorage.getItem(key(code)); return s ? normalize(JSON.parse(s)) : null; };
  const notify = (code) => { for (const cb of subs.get(code) || []) cb(read(code)); };
  ch.onmessage = (e) => notify(e.data);
  return {
    kind: 'local',
    subscribe(code, cb) {
      if (!subs.has(code)) subs.set(code, new Set());
      subs.get(code).add(cb);
      queueMicrotask(() => cb(read(code)));
      return () => subs.get(code).delete(cb);
    },
    async transact(code, fn) {
      const out = fn(read(code));
      if (out === undefined) return read(code);
      const s = strip(out);
      if (s === undefined) localStorage.removeItem(key(code)); else localStorage.setItem(key(code), JSON.stringify(s));
      ch.postMessage(code); notify(code);
      return read(code);
    },
  };
}

async function firebaseBackend() {
  const { initializeApp } = await import(FB + 'firebase-app.js');
  const { getDatabase, ref, onValue, runTransaction } = await import(FB + 'firebase-database.js');
  const db = getDatabase(initializeApp(firebaseConfig));
  return {
    kind: 'firebase',
    subscribe(code, cb) { return onValue(ref(db, 'rooms/' + code), (snap) => cb(normalize(snap.val()))); },
    async transact(code, fn) {
      // 初回はローカルキャッシュが空(null)で呼ばれることがある。null を返せばサーバー値で再実行される。
      const res = await runTransaction(ref(db, 'rooms/' + code), (cur) => {
        const out = fn(normalize(cur));
        return out === undefined ? undefined : strip(out) ?? null;
      });
      return normalize(res.snapshot.val());
    },
  };
}
