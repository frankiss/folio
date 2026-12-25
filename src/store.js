// IndexedDB: caché local de hojas (offline) + clave/valor
const DB = 'folio', VER = 1;
let dbp;
function db() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('files', { keyPath: 'key' });
      d.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const r = fn(t.objectStore(store));
    let out;
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const clean = r => ({ key: r.key, path: r.path, rev: r.rev ?? null, text: r.text, modified: r.modified, dirty: !!r.dirty });

export const files = {
  get: k => tx('files', 'readonly', s => s.get(k)),
  put: r => tx('files', 'readwrite', s => s.put(clean(r))),
  del: k => tx('files', 'readwrite', s => s.delete(k)),
  all: () => tx('files', 'readonly', s => s.getAll()),
  clear: () => tx('files', 'readwrite', s => s.clear()),
};
export const kv = {
  get: k => tx('kv', 'readonly', s => s.get(k)),
  set: (k, v) => tx('kv', 'readwrite', s => s.put(v, k)),
  del: k => tx('kv', 'readwrite', s => s.delete(k)),
};
