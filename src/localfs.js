// Backend "solo este dispositivo" (modo demo / sin Dropbox). Misma interfaz que Dropbox.
import { kv } from './store.js';
import { StorageError, ConflictError } from './errors.js';

const SEED = {
  '/Novela/01 Capítulo uno.md': '# Capítulo uno\n\nLa lluvia había empezado antes del amanecer y no parecía tener intención de detenerse. *Elena* contaba las gotas en el cristal como quien cuenta deudas.\n\nNadie en la casa sabía todavía lo de la carta.\n',
  '/Novela/02 Capítulo dos.md': '# Capítulo dos\n\nEl tren de las siete salió con veinte minutos de retraso.\n\n> «Nunca se llega tarde a un lugar del que no se quiere volver», decía su abuelo.\n',
  '/Novela/Personajes/Elena.md': '# Elena\n\n- 34 años, archivista\n- Miedo: los espacios abiertos\n- Deseo: saber quién escribió la carta\n',
  '/Notas/Ideas sueltas.md': '# Ideas sueltas\n\n- Un reloj que adelanta exactamente lo que el dueño miente\n- **Título alternativo:** _La casa de las cartas_\n',
};

export class LocalFS {
  constructor() { this.kind = 'local'; }
  async _load(root) {
    let fs = await kv.get('localfs');
    if (!fs) {
      fs = { n: 1, items: {} };
      const t = new Date().toISOString();
      for (const [p, text] of Object.entries(SEED)) this._put(fs, root + p, text, t);
      await kv.set('localfs', fs);
    }
    return fs;
  }
  _mkdirs(fs, path) {
    const parts = path.split('/').filter(Boolean);
    let cur = '';
    for (const p of parts) {
      cur += '/' + p;
      if (!fs.items[cur.toLowerCase()]) fs.items[cur.toLowerCase()] = { type: 'folder', path: cur, lower: cur.toLowerCase() };
    }
  }
  _put(fs, path, text, modified) {
    this._mkdirs(fs, path.slice(0, path.lastIndexOf('/')));
    const lower = path.toLowerCase();
    const ex = fs.items[lower];
    const hist = ex?.history || [];
    if (ex) hist.unshift({ rev: ex.rev, text: ex.text, modified: ex.modified });
    const rev = 'L' + (fs.n++).toString(36);
    fs.items[lower] = { type: 'file', path: ex?.path || path, lower, rev, text, modified, size: text.length, history: hist.slice(0, 30) };
    return fs.items[lower];
  }
  async list(root) {
    const fs = await this._load(root); const rl = root.toLowerCase();
    return Object.values(fs.items).filter(e => e.lower.startsWith(rl + '/'))
      .map(({ type, path, lower, rev, modified, size }) => ({ type, path, lower, rev, modified, size }));
  }
  async read(path) {
    const fs = await kv.get('localfs');
    if (path.startsWith('rev:')) {
      for (const e of Object.values(fs.items)) for (const h of e.history || []) if (h.rev === path.slice(4)) return { text: h.text, rev: h.rev };
      throw new StorageError(409, 'path/not_found');
    }
    const e = fs.items[path.toLowerCase()];
    if (!e || e.type !== 'file') throw new StorageError(409, 'path/not_found');
    return { text: e.text, rev: e.rev, modified: e.modified, path: e.path };
  }
  async write(path, text, rev, opts = {}) {
    const fs = await kv.get('localfs');
    let lower = path.toLowerCase();
    const ex = fs.items[lower];
    if (ex && !opts.overwrite) {
      if (!rev) {
        if (!opts.autorename) throw new ConflictError();
        const dot = path.lastIndexOf('.');
        for (let i = 1; fs.items[lower]; i++) { path = path.slice(0, dot) + ` (${i})` + path.slice(dot); lower = path.toLowerCase(); }
      } else if (ex.rev !== rev) throw new ConflictError();
    } else if (!ex && rev && !opts.overwrite) throw new ConflictError('path/conflict/not_found');
    const e = this._put(fs, path, text, new Date().toISOString());
    await kv.set('localfs', fs);
    return { rev: e.rev, path: e.path, lower: e.lower, modified: e.modified };
  }
  async mkdir(path) {
    const fs = await kv.get('localfs');
    if (fs.items[path.toLowerCase()]) throw new StorageError(409, 'path/conflict/folder');
    this._mkdirs(fs, path); await kv.set('localfs', fs);
    return { type: 'folder', path, lower: path.toLowerCase() };
  }
  async move(from, to) {
    const fs = await kv.get('localfs');
    const fl = from.toLowerCase(), tl = to.toLowerCase();
    if (fs.items[tl] && tl !== fl) throw new StorageError(409, 'to/conflict');
    for (const k of Object.keys(fs.items)) {
      if (k === fl || k.startsWith(fl + '/')) {
        const e = fs.items[k]; delete fs.items[k];
        e.path = to + e.path.slice(from.length); e.lower = e.path.toLowerCase();
        fs.items[e.lower] = e;
      }
    }
    this._mkdirs(fs, to.slice(0, to.lastIndexOf('/')));
    await kv.set('localfs', fs);
    const e = fs.items[tl];
    return { type: e.type, path: e.path, lower: e.lower, rev: e.rev, modified: e.modified };
  }
  async remove(path) {
    const fs = await kv.get('localfs'); const l = path.toLowerCase();
    for (const k of Object.keys(fs.items)) if (k === l || k.startsWith(l + '/')) delete fs.items[k];
    await kv.set('localfs', fs);
  }
  async revisions(path) {
    const fs = await kv.get('localfs'); const e = fs.items[path.toLowerCase()];
    if (!e) return [];
    return [{ rev: e.rev, modified: e.modified, size: e.text.length }, ...(e.history || []).map(h => ({ rev: h.rev, modified: h.modified, size: h.text.length }))];
  }
  async readRev(rev) {
    const fs = await kv.get('localfs');
    for (const e of Object.values(fs.items)) {
      if (e.rev === rev) return { text: e.text, rev };
      for (const h of e.history || []) if (h.rev === rev) return { text: h.text, rev };
    }
    throw new StorageError(409, 'not_found');
  }
}
