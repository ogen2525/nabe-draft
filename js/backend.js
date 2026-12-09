// 部屋データの保存先。Firebase Realtime Database か、ローカルお試しモード（同じブラウザ内のタブ間）。
// Backend = { kind, subscribe(code, cb) -> unsubscribe, transact(code, fn) -> Promise<room|null>,
//             subscribePhotos(code, cb(map)) -> unsubscribe, setPhoto(code, iid, dataUrl) -> Promise,
//             now() -> サーバー時刻に補正した現在時刻(ms) }
// 写真は部屋本体と分けて photos/{code}/{iid} に置く（トランザクションのたびに画像を送らないため）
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

async function localBackend() {
  // 保存先は IndexedDB。読み→書きを1つの readwrite トランザクションで行うので、タブ間でも書き込みが失われない。
  // 他タブへは BroadcastChannel で版番号(rev)付きのデータ本体を送る。
  const db = await new Promise((ok, ng) => {
    const req = indexedDB.open('nabe-local', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => ok(req.result); req.onerror = () => ng(req.error);
  });
  const tx = (key, fn) => new Promise((ok, ng) => {
    const t = db.transaction('kv', 'readwrite'); const st = t.objectStore('kv');
    let result;
    const req = st.get(key);
    req.onsuccess = () => {
      const { value, write } = fn(req.result);
      result = value;
      if (write !== undefined) st.put(write, key);
    };
    t.oncomplete = () => ok(result); t.onerror = () => ng(t.error); t.onabort = () => ng(t.error);
  });
  const ch = new BroadcastChannel('nabe');
  const subs = new Map(), psubs = new Map(), rev = new Map();
  const emit = (map, code, v) => { for (const cb of map.get(code) || []) cb(v); };
  ch.onmessage = ({ data: d }) => {
    if (d.kind === 'photos') emit(psubs, d.code, d.map);
    else if (d.kind === 'room' && d.rev > (rev.get(d.code) || 0)) { rev.set(d.code, d.rev); emit(subs, d.code, normalize(d.room)); }
  };
  const getEntry = (code) => tx('room:' + code, (cur) => ({ value: cur || { rev: 0, room: null } }));
  return {
    kind: 'local',
    now: () => Date.now(),
    subscribe(code, cb) {
      if (!subs.has(code)) subs.set(code, new Set());
      subs.get(code).add(cb);
      getEntry(code).then((e) => { if (e.rev >= (rev.get(code) || 0)) { rev.set(code, e.rev); cb(normalize(e.room)); } });
      return () => subs.get(code).delete(cb);
    },
    async transact(code, fn) {
      const res = await tx('room:' + code, (cur) => {
        const e = cur || { rev: 0, room: null };
        const out = fn(normalize(e.room));
        if (out === undefined) return { value: { changed: false, e } };
        const next = { rev: e.rev + 1, room: strip(out) ?? null };
        return { value: { changed: true, e: next }, write: next };
      });
      if (res.changed) {
        ch.postMessage({ kind: 'room', code, ...res.e });
        if (res.e.rev > (rev.get(code) || 0)) { rev.set(code, res.e.rev); emit(subs, code, normalize(res.e.room)); }
      }
      return normalize(res.e.room);
    },
    subscribePhotos(code, cb) {
      if (!psubs.has(code)) psubs.set(code, new Set());
      psubs.get(code).add(cb);
      tx('photos:' + code, (cur) => ({ value: cur || {} })).then(cb);
      return () => psubs.get(code).delete(cb);
    },
    async setPhoto(code, iid, url) {
      const m = await tx('photos:' + code, (cur) => { const n = { ...(cur || {}), [iid]: url }; return { value: n, write: n }; });
      ch.postMessage({ kind: 'photos', code, map: m });
      emit(psubs, code, m);
    },
  };
}

async function firebaseBackend() {
  const { initializeApp } = await import(FB + 'firebase-app.js');
  const { getDatabase, ref, onValue, runTransaction, set } = await import(FB + 'firebase-database.js');
  const db = getDatabase(initializeApp(firebaseConfig));
  // 端末の時計のずれを、Firebase のサーバー時刻との差で補正する
  let offset = 0;
  onValue(ref(db, '.info/serverTimeOffset'), (snap) => { offset = snap.val() || 0; });
  return {
    kind: 'firebase',
    now: () => Date.now() + offset,
    subscribe(code, cb) { return onValue(ref(db, 'rooms/' + code), (snap) => cb(normalize(snap.val()))); },
    async transact(code, fn) {
      // 初回はローカルキャッシュが空(null)で呼ばれることがある。null を返せばサーバー値で再実行される。
      const res = await runTransaction(ref(db, 'rooms/' + code), (cur) => {
        const out = fn(normalize(cur));
        return out === undefined ? undefined : strip(out) ?? null;
      });
      return normalize(res.snapshot.val());
    },
    subscribePhotos(code, cb) { return onValue(ref(db, 'photos/' + code), (snap) => cb(snap.val() || {})); },
    setPhoto(code, iid, url) { return set(ref(db, `photos/${code}/${iid}`), url); },
  };
}
