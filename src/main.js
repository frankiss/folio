import { marked } from 'marked';
import { zipSync, strToU8 } from 'fflate';
import { diffWordsWithSpace } from 'diff';
import { files, kv } from './store.js';
import { ConflictError, StorageError } from './errors.js';
import { Dropbox, authUrl, finishAuth, hasToken, logout, redirectUri } from './dropbox.js';
import { LocalFS } from './localfs.js';
import { createEditor } from './editor.js';

// ───────────────────────── utilidades
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const debounce = (fn, ms) => {
  let t, args;
  const d = (...a) => { args = a; clearTimeout(t); t = setTimeout(() => { t = null; fn(...args); }, ms); };
  d.flush = () => { if (t) { clearTimeout(t); t = null; return fn(...(args || [])); } };
  return d;
};
const TEXT_EXT = /\.(md|markdown|txt|text)$/i;
const META = '.folio.json';
const baseName = p => p.slice(p.lastIndexOf('/') + 1);
const dirName = p => p.slice(0, p.lastIndexOf('/'));
const stripExt = n => n.replace(/\.[^.]+$/, '');
const extOf = n => (n.match(/\.[^.]+$/) || ['.md'])[0];
const sanitize = s => s.replace(/[\\/:*?"<>|#%]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
const isNarrow = () => innerWidth < 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const stripC = s => s.replace(/%%[\s\S]*?%%/g, '');
const words = s => (stripC(s).match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu) || []).length;
const fold = s => { let o = ''; for (let i = 0; i < s.length; i++) { const c = s[i]; const f = c.normalize('NFD')[0].toLowerCase(); o += f.length === 1 ? f : c; } return o; };
const fmtDate = ms => {
  const d = new Date(ms), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : '2-digit' });
};
const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

// ───────────────────────── iconos (trazo, 24×24)
const svg = d => `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.8-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.1 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.8 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.8h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  sync: svg('<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 3v5h5"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 21v-5h-5"/>'),
  sidebar: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>'),
  panes: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 4v16M13 4v16"/>'),
  split: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>'),
  link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>'),
  export: svg('<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>'),
  pen: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
  focus: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>'),
  typewriter: svg('<path d="M4 12h16"/><path d="M8 8h8M8 16h8" opacity=".45"/><path d="M12 9v6"/>'),
  eye: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  list: svg('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="2.6"/>'),
  moon: svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
  more: '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
};

// ───────────────────────── estado
const DEFAULTS = {
  mode: null, appKey: '', root: '/Escritura', theme: 'auto', font: 'serif', size: 19, measure: 36, lh: 1.65,
  libw: 240, listw: 310, lang: 'es', autoBackup: true, diary: 'Diario', dailyGoal: 0, smart: true, focus: false, typewriter: false, split: false, linkScroll: false, autohide: true, sort: 'manual', layout: 'all', group: null, sep: 'blank',
};
const S = {
  settings: { ...DEFAULTS, ...JSON.parse(localStorage.getItem('folio.settings') || '{}') },
  backend: null, cache: new Map(), folderEntries: [], folders: new Map(), tree: null,
  meta: { order: {}, goals: {} }, metaRev: null, metaDirty: false,
  active: 0, collapsed: new Set(JSON.parse(localStorage.getItem('folio.collapsed') || '[]')),
  preview: false, status: '',
};
const saveSettings = () => localStorage.setItem('folio.settings', JSON.stringify(S.settings));
const normRoot = r => { r = (r || '').trim().replace(/\/+$/, ''); return r && !r.startsWith('/') ? '/' + r : r; };
const rootLower = () => S.root.toLowerCase();
Object.defineProperty(S, 'root', { get: () => normRoot(S.settings.root) });
const P = []; // paneles de edición: {ed, key, el}
const ed = () => P[S.active].ed;
Object.defineProperty(S, 'current', { get: () => P[S.active]?.key ?? null });
const visiblePanes = () => S.settings.split ? P : P.slice(0, 1);
function paneReplace(key, text) { for (const p of P) if (p.key === key) p.ed.replace(text, false); }
function rekeyAll(oldK, newK) { for (const p of P) { p.ed.rekey(oldK, newK); if (p.key === oldK) p.key = newK; } savePanes(); }
function forgetKey(k) { for (const p of P) { p.ed.forget(k); if (p.key === k) closePane(p); } }
function savePanes() { localStorage.setItem('folio.panes', JSON.stringify({ keys: P.map(p => p.key), active: S.active })); }

// ───────────────────────── registros
const wc = rec => (rec._w ??= words(rec.text));
const titleOf = rec => {
  for (const l of rec.text.split('\n')) {
    const t = l.replace(/^\s*#{1,6}\s*/, '').replace(/[*_`~>\[\]]/g, '').trim();
    if (t) return t.slice(0, 90);
  }
  return stripExt(baseName(rec.path));
};
const excerptOf = rec => {
  const lines = rec.text.split('\n').filter(l => l.trim());
  return lines.slice(1).join(' ').replace(/[#*_`~>\[\]]/g, '').replace(/\s+/g, ' ').slice(0, 170);
};
async function saveRec(rec) { await files.put(rec); }
function touch(rec, text) { rec.text = text; rec._w = undefined; rec._f = undefined; rec.dirty = true; rec.modified = Date.now(); }

// ───────────────────────── árbol de grupos
function buildTree() {
  const rl = rootLower();
  const mk = (lower, path) => ({ lower, path, name: lower === rl ? (baseName(S.root) || 'Dropbox') : baseName(path), children: [], files: [] });
  const map = new Map([[rl, mk(rl, S.root)]]);
  const ensure = (lower, path) => {
    if (map.has(lower)) return map.get(lower);
    if (!lower.startsWith(rl + '/')) return map.get(rl);
    const parent = ensure(dirName(lower), dirName(path));
    const n = mk(lower, path); map.set(lower, n); parent.children.push(n); return n;
  };
  for (const f of [...S.folderEntries].sort((a, b) => a.lower.length - b.lower.length)) ensure(f.lower, f.path);
  for (const rec of S.cache.values()) ensure(dirName(rec.key), dirName(rec.path)).files.push(rec);
  ensure(diaryLower(), diaryPath());
  const byName = (a, b) => a.name.localeCompare(b.name, 'es', { numeric: true });
  for (const n of map.values()) n.children.sort(byName);
  S.folders = map; S.tree = map.get(rl);
}
const deep = (node, fn) => { fn(node); node.children.forEach(c => deep(c, fn)); };
const deepFiles = node => { const out = []; deep(node, n => out.push(...orderedFiles(n))); return out; };
const deepWords = node => deepFiles(node).reduce((s, r) => s + wc(r), 0);

function orderedFiles(node, sort = S.settings.sort) {
  const byName = (a, b) => baseName(a.path).localeCompare(baseName(b.path), 'es', { numeric: true });
  const list = [...node.files];
  if (sort === 'name') return list.sort(byName);
  if (sort === 'date') return list.sort((a, b) => b.modified - a.modified);
  const idx = new Map((S.meta.order[node.lower] || []).map((n, i) => [n, i]));
  return list.sort((a, b) => {
    const ia = idx.get(baseName(a.key)), ib = idx.get(baseName(b.key));
    if (ia != null && ib != null) return ia - ib;
    if (ia != null) return -1; if (ib != null) return 1;
    return byName(a, b);
  });
}
const diaryPath = () => `${S.root}/${S.settings.diary || 'Diario'}`;
const diaryLower = () => diaryPath().toLowerCase();
function currentNode() { return S.folders.get(S.settings.group) || S.tree; }
function sheetsForGroup() {
  const g = S.settings.group;
  if (g === '*all') return [...S.cache.values()].sort((a, b) => b.modified - a.modified);
  if (g === '*recent') return [...S.cache.values()].filter(r => r.modified > Date.now() - 7 * 864e5).sort((a, b) => b.modified - a.modified);
  if (g === diaryLower()) return [...(S.folders.get(g)?.files || [])].sort((a, b) => b.key.localeCompare(a.key));
  return orderedFiles(currentNode());
}

// ───────────────────────── meta (orden manual + objetivos), sincronizado como .folio.json
const metaPath = () => S.root + '/' + META;
async function persistMeta() { S.metaDirty = true; await kv.set('meta', { meta: S.meta, rev: S.metaRev, dirty: true }); saveMetaRemote(); }
const saveMetaRemote = debounce(async () => {
  if (!S.backend || !navigator.onLine) return;
  try {
    const m = await S.backend.write(metaPath(), JSON.stringify(S.meta, null, 1), null, { overwrite: true });
    S.metaRev = m.rev; S.metaDirty = false;
    await kv.set('meta', { meta: S.meta, rev: S.metaRev, dirty: false });
  } catch (e) { console.warn('meta', e); }
}, 1500);
const normMeta = m => ({ order: m?.order || {}, goals: m?.goals || {} });

// ───────────────────────── estado de sincronización
function setStatus(kind, detail = '') {
  S.status = kind;
  const pend = [...S.cache.values()].filter(r => r.dirty).length;
  const txt = {
    sync: 'Sincronizando…', saving: 'Guardando…', error: '⚠︎ ' + (detail || 'Error'),
    offline: `Sin conexión${pend ? ` · ${pend} pendiente${pend > 1 ? 's' : ''}` : ''}`,
    ok: pend ? `${pend} pendiente${pend > 1 ? 's' : ''}` : (S.backend?.kind === 'local' ? 'Local (este iPad)' : 'Sincronizado'),
  }[kind] || '';
  const el = $('#sync'); el.textContent = txt; el.dataset.kind = kind; el.title = detail;
}
function toast(msg, ms = 3800, onClick) {
  document.querySelectorAll('.toast').forEach(x => x.remove());
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  if (onClick) { t.classList.add('action'); t.onclick = () => { t.remove(); onClick(); }; }
  document.body.append(t); requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 400); }, ms);
}
function handleError(e, ctx = '') {
  console.error(ctx, e);
  log('error', (ctx ? ctx + ': ' : '') + (e.message || e));
  if (e.auth) { setStatus('error', 'Reconecta Dropbox'); toast(e.message, 6000); return; }
  setStatus(navigator.onLine ? 'error' : 'offline', e.message);
  if (ctx) toast(`${ctx}: ${e.message}`, 6000);
}

// ───────────────────────── historial de escritura (por dispositivo)
const HIST = (() => { try { return JSON.parse(localStorage.getItem('folio.hist') || '{}'); } catch { return {}; } })();
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const saveHist = debounce(() => { try { localStorage.setItem('folio.hist', JSON.stringify(HIST)); } catch {} }, 1500);
function addHist(delta) { if (!delta) return; const k = dayKey(); HIST[k] = (HIST[k] || 0) + delta; saveHist(); renderToday(); }
function streak() {
  const goal = S.settings.dailyGoal || 1; let n = 0; const d = new Date();
  if ((HIST[dayKey(d)] || 0) < goal) d.setDate(d.getDate() - 1); // hoy aún cuenta si se cumple
  while ((HIST[dayKey(d)] || 0) >= goal) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function renderToday() {
  const el = $('#today'); if (!el) return;
  const v = Math.max(0, HIST[dayKey()] || 0), g = S.settings.dailyGoal;
  el.hidden = !g && !v;
  el.innerHTML = g ? `${ring(Math.min(1, v / g))}<span>${v.toLocaleString('es-ES')}/${g.toLocaleString('es-ES')}</span>` : `<span>hoy ${v.toLocaleString('es-ES')}</span>`;
  el.title = g ? `Objetivo diario: ${v} de ${g} palabras · racha ${streak()} días` : `Palabras escritas hoy en este dispositivo`;
}

// ───────────────────────── registro de sincronización
const LOG = (() => { try { return JSON.parse(localStorage.getItem('folio.log') || '[]'); } catch { return []; } })();
const saveLog = debounce(() => { try { localStorage.setItem('folio.log', JSON.stringify(LOG)); } catch {} }, 1000);
function log(kind, msg) { LOG.push({ t: Date.now(), kind, msg }); if (LOG.length > 300) LOG.splice(0, LOG.length - 300); saveLog(); }
function showLog() {
  const rows = [...LOG].reverse().map(l => `<tr class="lg-${l.kind}"><td>${new Date(l.t).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td><td>${esc(l.msg)}</td></tr>`).join('');
  const m = modal(`<h3>Registro de sincronización</h3><div class="logbox"><table class="log">${rows || '<tr><td>Vacío</td></tr>'}</table></div>
    <div class="btns"><button data-clear class="danger">Borrar</button><span class="sp"></span><button data-copy>Copiar</button><button data-x class="primary" autofocus>Cerrar</button></div>`, { cls: 'wide' });
  m.querySelector('[data-x]').onclick = () => m.close();
  m.querySelector('[data-clear]').onclick = () => { LOG.length = 0; saveLog(); m.close(); };
  m.querySelector('[data-copy]').onclick = async () => {
    const txt = LOG.map(l => `${new Date(l.t).toISOString()} [${l.kind}] ${l.msg}`).join('\n');
    try { await navigator.clipboard.writeText(txt); toast('Registro copiado.'); } catch { toast('No se pudo copiar.'); }
  };
}

// ───────────────────────── sincronización
async function pool(items, n, fn) {
  const q = [...items];
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()); }));
}
const conflictPath = p => `${dirName(p)}/${stripExt(baseName(p))} (conflicto ${stamp()})${extOf(p)}`;

let syncQueued = null;
function sync() { return syncQueued ||= locked(() => { syncQueued = null; return syncNow(); }); }
async function syncNow() {
  if (!S.backend) return;
  if (!navigator.onLine) { setStatus('offline'); return; }
  setStatus('sync');
  const t0 = Date.now(); let nDown = 0, nDel = 0;
  try {
    persistLocal.flush();
    let entries;
    try { entries = await S.backend.list(S.root); }
    catch (e) { if (e instanceof StorageError && e.notFound && S.root) { await S.backend.mkdir(S.root); entries = []; } else throw e; }
    const rl = rootLower();
    S.cursor = entries.cursor || null;
    const isHidden = l => l.slice(rl.length).split('/').some((seg, i) => seg.startsWith('.') || (i === 1 && (seg === '_backups' || seg === '_export')));
    S.folderEntries = entries.filter(e => e.type === 'folder' && !isHidden(e.lower));
    await kv.set('folders', S.folderEntries);
    const remote = new Map(entries.filter(e => e.type === 'file' && TEXT_EXT.test(e.lower) && !isHidden(e.lower)).map(e => [e.lower, e]));

    const metaE = entries.find(e => e.lower === metaPath().toLowerCase());
    if (metaE && metaE.rev !== S.metaRev && !S.metaDirty) {
      try { const r = await S.backend.read(metaE.path); S.meta = normMeta(JSON.parse(r.text)); S.metaRev = metaE.rev; await kv.set('meta', { meta: S.meta, rev: S.metaRev }); }
      catch (e) { console.warn('meta corrupta', e); }
    }

    const down = [];
    for (const [k, e] of remote) {
      const loc = S.cache.get(k);
      if (!loc) down.push(e);
      else if (loc.rev !== e.rev) {
        if (loc.dirty && loc.rev) await keepBoth(loc, e);
        else if (!loc.dirty) down.push(e);
        else down.push(e); // creado aquí sin subir y también existe remoto → keepBoth tras descargar
      } else if (loc.path !== e.path) { loc.path = e.path; await saveRec(loc); }
    }
    await pool(down, 4, async e => {
      const loc = S.cache.get(e.lower);
      if (loc?.dirty && !loc.rev) { await keepBoth(loc, e); return; }
      const r = await S.backend.read(e.path);
      const cur = S.cache.get(e.lower); // puede haberse editado durante la descarga
      if (cur?.dirty) { if (cur.rev !== (r.rev || e.rev)) await keepBoth(cur, e); return; }
      const rec = Object.assign(cur || {}, { key: e.lower, path: e.path, rev: r.rev || e.rev, text: r.text, modified: Date.parse(e.modified) || Date.now(), dirty: false, _w: undefined, _f: undefined });
      S.cache.set(rec.key, rec); paneReplace(rec.key, rec.text); await saveRec(rec); nDown++;
    });
    for (const [k, loc] of [...S.cache]) {
      if (remote.has(k)) continue;
      if (loc.rev && !loc.dirty) { S.cache.delete(k); await files.del(k); forgetKey(k); nDel++; log('info', `Borrada en remoto: ${baseName(loc.path)}`); }
      else if (loc.rev && loc.dirty) { loc.rev = null; } // borrado en remoto pero editado aquí → se vuelve a crear
    }
    const nUp = [...S.cache.values()].filter(r => r.dirty).length;
    await pushAllNow();
    if (S.metaDirty) saveMetaRemote();
    setStatus('ok');
    log('info', `Sincronizado en ${Date.now() - t0} ms · ${remote.size} hojas · ↓${nDown} ↑${nUp}${nDel ? ` · ✕${nDel}` : ''}`);
    maybeAutoBackup(entries);
    startLongpoll();
  } catch (e) { handleError(e, 'Sincronización'); }
  finally { render(); }
}

// Conflicto: la versión local se guarda como copia y la remota pasa a ser la oficial.
async function keepBoth(loc, remoteEntry) {
  const r = await S.backend.read(remoteEntry.path);
  const rev = r.rev || remoteEntry.rev;
  if (r.text === loc.text) { loc.rev = rev; loc.dirty = false; await saveRec(loc); return; } // mismo contenido: no hay conflicto
  let saved = loc.text;
  let m = await S.backend.write(conflictPath(loc.path), saved, null, { autorename: true });
  while (loc.text !== saved) { saved = loc.text; m = await S.backend.write(m.path, saved, m.rev); } // se siguió escribiendo
  const copy = { key: m.lower || m.path.toLowerCase(), path: m.path, rev: m.rev, text: saved, modified: Date.now(), dirty: false };
  touch(loc, r.text);
  Object.assign(loc, { path: remoteEntry.path, rev, dirty: false, modified: Date.parse(remoteEntry.modified) || Date.now() });
  paneReplace(loc.key, loc.text);
  S.cache.set(copy.key, copy); await saveRec(copy); await saveRec(loc);
  log('warn', `Conflicto en ${baseName(loc.path)} → copia ${baseName(copy.path)}`);
  toast(`Conflicto en «${baseName(loc.path)}»: tu versión se guardó como copia. Toca aquí para comparar.`, 10000, () => compareConflict(copy));
}

// Subidas y sincronizaciones van en una sola cola: si se solapan, la sincronización
// compara un listado antiguo con la revisión nueva y genera conflictos falsos.
let queue = Promise.resolve();
function locked(fn) { const r = queue.then(fn); queue = r.catch(() => {}); return r; }
function push(key) { return locked(() => pushNow(key)); }
function pushAll() { return locked(pushAllNow); }

async function pushNow(key, retry = true) {
  const rec = S.cache.get(key);
  if (!rec || !rec.dirty || !S.backend || !navigator.onLine) return;
  setStatus('saving');
  const text = rec.text;
  try {
    const m = await S.backend.write(rec.path, text, rec.rev);
    rec.rev = m.rev; if (rec.text === text) rec.dirty = false; await saveRec(rec);
    log('info', `Subida: ${baseName(rec.path)}`);
    setStatus('ok');
  } catch (e) {
    if (e instanceof ConflictError) {
      try {
        const remote = await S.backend.read(rec.path).catch(err => { if (err.notFound) return null; throw err; });
        if (!remote) { rec.rev = null; if (retry) await pushNow(key, false); }
        else if (remote.text === text) { rec.rev = remote.rev; rec.dirty = rec.text !== text; await saveRec(rec); setStatus('ok'); }
        else await keepBoth(rec, { path: rec.path, rev: remote.rev, modified: remote.modified });
      } catch (e2) { handleError(e2, 'Conflicto'); }
    } else handleError(e);
  } finally { renderListSoon(); }
}
async function pushAllNow() { for (const r of [...S.cache.values()].filter(r => r.dirty)) await pushNow(r.key); }

const persistLocal = debounce(async key => { const r = S.cache.get(key); if (r) await saveRec(r); }, 400);
const pushSoon = debounce(() => pushAll(), 2500);

// ───────────────────────── editor ↔ documento
function onChange(i, text) {
  const key = P[i].key, rec = S.cache.get(key); if (!rec) return;
  const before = wc(rec);
  touch(rec, text);
  if (!S.noHist) addHist(wc(rec) - before);
  for (const p of P) if (p !== P[i] && p.key === key) p.ed.replace(text, false);
  persistLocal(rec.key); pushSoon();
  if (S.settings.autohide && i === S.active) document.body.classList.add('writing');
  updateDocStats(); renderPaneHeads(); renderListSoon();
  if (S.preview) renderPreview();
}
let selStats = null;
function onSelection(i, state) {
  if (i !== S.active) return;
  const s = state.selection.main;
  const ns = s.empty ? null : words(state.sliceDoc(s.from, s.to));
  if (ns !== selStats) { selStats = ns; updateDocStats(); }
}
function setActive(i) {
  if (!S.settings.split) i = 0;
  if (S.active === i) return;
  S.active = i; selStats = null;
  setActiveClasses();
  savePanes(); updateDocStats(); renderList();
  if (S.preview) renderPreview();
}
function setActiveClasses() { P.forEach((p, j) => p.el.classList.toggle('active', j === S.active)); }
function openDoc(key, sel) {
  const rec = S.cache.get(key); if (!rec) return;
  persistLocal.flush();
  const p = P[S.active];
  p.key = key; p.ed.open(key, rec.text); p.el.classList.remove('empty');
  savePanes(); syncHasDoc();
  if (S.preview) renderPreview();
  updateDocStats(); renderPaneHeads(); renderList();
  if (isNarrow()) setLayout('editor');
  if (sel) p.ed.select(sel[0], sel[1]); else if (!isNarrow()) p.ed.focus();
}
function closePane(p) { p.key = null; p.ed.close(); p.el.classList.add('empty'); savePanes(); syncHasDoc(); updateDocStats(); renderPaneHeads(); }
function closeAll() { P.forEach(closePane); }
function syncHasDoc() { document.body.classList.toggle('has-doc', visiblePanes().some(p => p.key)); }
function renderPaneHeads() {
  P.forEach(p => {
    const rec = S.cache.get(p.key);
    p.el.querySelector('.ph-title').textContent = rec ? titleOf(rec) : 'Elige una hoja en la lista';
    p.el.querySelector('.ph-words').textContent = rec ? `${wc(rec).toLocaleString('es-ES')} pal.` : '';
  });
}
function toggleSplit() {
  S.settings.split = !S.settings.split; saveSettings();
  document.body.classList.toggle('split', S.settings.split);
  if (S.settings.split) {
    if (!isNarrow() && S.settings.layout === 'all') setLayout('list');
    if (!P[1].key || !S.cache.has(P[1].key)) {
      const cand = sheetsForGroup().find(r => r.key !== P[0].key);
      if (cand) { P[1].key = cand.key; P[1].ed.open(cand.key, cand.text); P[1].el.classList.remove('empty'); }
    }
    S.active = 1;
    toast('Pantalla dividida: la hoja que elijas en la lista se abre en el lado activo.', 3000);
  } else S.active = 0;
  setActiveClasses(); savePanes(); syncHasDoc(); renderPaneHeads(); updateDocStats(); renderList();
}
// desplazamiento enlazado (proporcional) entre ambos lados
let scrollLock = false;
function bindLinkedScroll() {
  P.forEach((p, i) => p.ed.view.scrollDOM.addEventListener('scroll', () => {
    if (!S.settings.split || !S.settings.linkScroll || scrollLock) return;
    const a = p.ed.view.scrollDOM, b = P[1 - i].ed.view.scrollDOM;
    const r = a.scrollTop / Math.max(1, a.scrollHeight - a.clientHeight);
    scrollLock = true; b.scrollTop = r * (b.scrollHeight - b.clientHeight);
    requestAnimationFrame(() => { scrollLock = false; });
  }, { passive: true }));
}

function goalFor(key) { return S.meta.goals[key]; }
function progress(goal, rec) {
  if (!goal?.target) return null;
  const v = goal.unit === 'chars' ? rec.text.length : wc(rec);
  return Math.min(1, v / goal.target);
}
function updateDocStats() {
  const rec = S.cache.get(S.current);
  $('#doc-title').textContent = rec ? titleOf(rec) : '';
  if (!rec) { $('#stats').textContent = ''; $('#goalbar').hidden = true; return; }
  const w = wc(rec);
  $('#stats').textContent = (selStats != null ? `${selStats} / ` : '') + `${w.toLocaleString('es-ES')} palabras`;
  const g = goalFor(rec.key), p = progress(g, rec);
  $('#goalbar').hidden = p == null;
  if (p != null) { const i = $('#goalbar i'); i.style.width = (p * 100).toFixed(1) + '%'; i.classList.toggle('done', p >= 1); $('#goalbar').title = `Objetivo: ${g.target} ${g.unit === 'chars' ? 'caracteres' : 'palabras'} (${Math.round(p * 100)} %)`; }
}

// ───────────────────────── render
function render() { buildTree(); renderTree(); renderList(); updateDocStats(); }
const renderListSoon = debounce(() => { buildTree(); renderTree(); renderList(); }, 300);

function ring(p) {
  if (p == null) return '';
  const c = 2 * Math.PI * 6, d = (c * p).toFixed(1);
  return `<svg class="ring${p >= 1 ? ' done' : ''}" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="6" stroke-dasharray="${d} ${c}" transform="rotate(-90 8 8)"/></svg>`;
}
function renderTree() {
  const g = S.settings.group || rootLower();
  const rows = [];
  const special = (k, name, n, icon) => `<div class="grp special${g === k ? ' active' : ''}" data-key="${k}"><span class="ic">${icon}</span><span class="name">${name}</span><span class="cnt">${n}</span></div>`;
  rows.push(special('*all', 'Todas las hojas', S.cache.size, '▤'));
  rows.push(special('*recent', 'Últimos 7 días', [...S.cache.values()].filter(r => r.modified > Date.now() - 7 * 864e5).length, '◷'));
  const dn = S.folders?.get(diaryLower());
  rows.push(special(esc(diaryLower()), 'Diario', dn ? dn.files.length : 0, '✎'));
  rows.push('<div class="sep"></div>');
  const walk = (n, depth) => {
    if (n.lower === diaryLower()) return;
    const kids = n.children.length, col = S.collapsed.has(n.lower);
    const goal = S.meta.goals[n.lower];
    const p = goal?.target ? Math.min(1, deepWords(n) / goal.target) : null;
    rows.push(`<div class="grp${g === n.lower ? ' active' : ''}" data-key="${esc(n.lower)}" style="--d:${depth}">
      <span class="tw" data-act="collapse">${kids ? (col ? '▸' : '▾') : ''}</span>
      <span class="name">${esc(n.name)}</span>${ring(p)}<span class="cnt">${deepFiles(n).length}</span>
      <button class="more" data-act="group-menu" aria-label="Opciones">${ICON.more}</button></div>`);
    if (!col) n.children.forEach(c => walk(c, depth + 1));
  };
  if (S.tree) walk(S.tree, 0);
  $('#tree').innerHTML = rows.join('');
}
function renderList() {
  const g = S.settings.group || rootLower();
  const node = S.folders.get(g);
  $('#group-title').textContent = g === '*all' ? 'Todas las hojas' : g === '*recent' ? 'Últimos 7 días' : (node?.name || '');
  const gg = node && S.meta.goals[node.lower];
  const gbox = $('#group-goal');
  if (gg?.target) {
    const w = deepWords(node), p = Math.min(1, w / gg.target);
    gbox.hidden = false;
    gbox.innerHTML = `<div class="gtxt">${w.toLocaleString('es-ES')} / ${gg.target.toLocaleString('es-ES')} palabras${gg.deadline ? ` · faltan ${Math.max(0, Math.ceil((Date.parse(gg.deadline) - Date.now()) / 864e5))} días` : ''}</div><div class="gbar"><i style="width:${(p * 100).toFixed(1)}%" class="${p >= 1 ? 'done' : ''}"></i></div>`;
  } else gbox.hidden = true;
  const list = sheetsForGroup();
  const showPath = g === '*all' || g === '*recent';
  $('#list').innerHTML = list.length ? list.map(r => {
    const p = progress(goalFor(r.key), r);
    const side = S.settings.split ? P.findIndex(p => p.key === r.key) : (r.key === S.current ? 0 : -1);
    return `<li class="sheet${r.key === S.current ? ' active' : ''}${side >= 0 ? ' open side' + side : ''}" data-key="${esc(r.key)}">
      <div class="t">${esc(titleOf(r))}</div>
      <div class="x">${esc(excerptOf(r))}</div>
      <div class="m">${showPath ? `<span class="pth">${esc(baseName(dirName(r.path)))}</span> · ` : ''}${wc(r).toLocaleString('es-ES')} pal. · ${fmtDate(r.modified)}${r.dirty ? ' <span class="dot" title="Pendiente de sincronizar">●</span>' : ''}${isConflict(r) ? ' <span class="cflag">conflicto</span>' : ''}${ring(p)}
      <button class="more" data-act="sheet-menu" aria-label="Opciones">${ICON.more}</button></div></li>`;
  }).join('') : `<li class="none">Sin hojas. Pulsa ✎ para crear una.</li>`;
  $('#sort').value = S.settings.sort;
}
function renderPreview() {
  const rec = S.cache.get(S.current);
  $('#preview').innerHTML = rec ? marked.parse(stripC(rec.text)) : '';
}

// ───────────────────────── layout / ajustes visuales
function setLayout(l) {
  S.settings.layout = l; saveSettings();
  document.body.dataset.layout = l;
}
function applySettings() {
  const st = S.settings, r = document.documentElement;
  const theme = st.theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : st.theme;
  r.dataset.theme = theme;
  const fonts = {
    serif: 'ui-serif, "New York", "Iowan Old Style", Georgia, serif',
    sans: 'system-ui, -apple-system, "SF Pro Text", "Helvetica Neue", sans-serif',
    mono: 'ui-monospace, "SF Mono", Menlo, monospace',
    duo: '"iA Writer Duo", ui-monospace, "SF Mono", Menlo, monospace',
  };
  r.style.setProperty('--ed-font', fonts[st.font] || fonts.serif);
  r.style.setProperty('--ed-size', st.size + 'px');
  r.style.setProperty('--ed-measure', st.measure + 'em');
  r.style.setProperty('--ed-lh', st.lh);
  r.style.setProperty('--libw', st.libw + 'px');
  r.style.setProperty('--listw', st.listw + 'px');
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(r).getPropertyValue('--pane').trim() || '#f6f4ef';
  document.body.dataset.layout = st.layout;
  document.body.classList.toggle('focus', !!st.focus);
  document.body.classList.toggle('tw', !!st.typewriter);
  P.forEach(p => p.ed.set({ focus: st.focus, typewriter: st.typewriter, lang: st.lang, smart: st.smart !== false }));
  document.body.classList.toggle('split', !!st.split);
  document.body.classList.toggle('linked', !!st.linkScroll);
}

// ───────────────────────── diálogos
function modal(html, { cls = '', onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal ${cls}">${html}</div>`;
  const close = () => { wrap.remove(); onClose?.(); };
  wrap.addEventListener('pointerdown', e => { if (e.target === wrap) close(); });
  wrap.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
  document.body.append(wrap);
  wrap.close = close;
  setTimeout(() => wrap.querySelector('[autofocus]')?.focus(), 50);
  return wrap;
}
function ask(title, value = '', { ok = 'Aceptar', placeholder = '' } = {}) {
  return new Promise(res => {
    let done = false;
    const m = modal(`<h3>${esc(title)}</h3><form><input name="v" value="${esc(value)}" placeholder="${esc(placeholder)}" autofocus autocomplete="off">
      <div class="btns"><button type="button" data-x>Cancelar</button><button class="primary">${esc(ok)}</button></div></form>`, { onClose: () => { if (!done) res(null); } });
    const f = m.querySelector('form');
    m.querySelector('[data-x]').onclick = () => m.close();
    f.onsubmit = e => { e.preventDefault(); done = true; res(f.v.value.trim() || null); m.close(); };
    setTimeout(() => f.v.select(), 60);
  });
}
function confirmDlg(msg, ok = 'Eliminar') {
  return new Promise(res => {
    let done = false;
    const m = modal(`<p>${msg}</p><div class="btns"><button data-x>Cancelar</button><button class="danger" data-ok autofocus>${esc(ok)}</button></div>`, { onClose: () => { if (!done) res(false); } });
    m.querySelector('[data-x]').onclick = () => m.close();
    m.querySelector('[data-ok]').onclick = () => { done = true; res(true); m.close(); };
  });
}
function menu(anchor, items) {
  document.querySelector('.menu')?.remove();
  const m = document.createElement('div'); m.className = 'menu';
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : `<button data-i="${i}" class="${it.danger ? 'danger' : ''}" ${it.disabled ? 'disabled' : ''}>${esc(it.label)}${it.hint ? `<kbd>${it.hint}</kbd>` : ''}</button>`).join('');
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(innerWidth - mw - 8, r.right - mw)) + 'px';
  m.style.top = (r.bottom + mh + 8 > innerHeight ? Math.max(8, r.top - mh - 4) : r.bottom + 4) + 'px';
  const off = e => { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('pointerdown', off, true); } };
  setTimeout(() => document.addEventListener('pointerdown', off, true));
  m.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    m.remove(); document.removeEventListener('pointerdown', off, true);
    items[+b.dataset.i].run();
  };
}
const requireOnline = () => { if (!navigator.onLine) { toast('Esta acción necesita conexión.'); return false; } return true; };

// ───────────────────────── acciones sobre hojas
function uniquePath(dir, base, ext) {
  let p = `${dir}/${base}${ext}`, i = 2;
  while (S.cache.has(p.toLowerCase()) || S.folders.has(p.toLowerCase())) p = `${dir}/${base} ${i++}${ext}`;
  return p;
}
async function newDiaryEntry() {
  if (!S.backend) return;
  const d = new Date(), p = n => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const path = `${diaryPath()}/${day}.md`, key = path.toLowerCase();
  S.settings.group = diaryLower(); saveSettings();
  let rec = S.cache.get(key);
  if (!rec) {
    rec = { key, path, rev: null, text: `# ${day} ${hm}\n\n`, modified: Date.now(), dirty: true };
    S.cache.set(key, rec); await saveRec(rec); render(); openDoc(key); pushSoon();
    log('info', `Entrada de diario creada: ${day}`);
  } else {
    render(); openDoc(key);
    const t = rec.text.replace(/\s*$/, '');
    if (!t.endsWith(`## ${hm}`) && !t.endsWith(`# ${day} ${hm}`)) ed().replace(`${t}\n\n## ${hm}\n\n`, true);
  }
  const end = ed().view.state.doc.length; ed().select(end, end);
}
async function newSheet() {
  if (!S.backend) return;
  if (S.settings.group === diaryLower()) return newDiaryEntry();
  let node = S.folders.get(S.settings.group) || S.tree;
  const path = uniquePath(node.path, 'Hoja ' + stamp(), '.md');
  const rec = { key: path.toLowerCase(), path, rev: null, text: '', modified: Date.now(), dirty: true };
  S.cache.set(rec.key, rec); await saveRec(rec);
  if (!S.folders.has(S.settings.group)) { S.settings.group = node.lower; saveSettings(); }
  const ord = orderedFiles(node).map(r => baseName(r.key)).filter(n => n !== baseName(rec.key));
  S.meta.order[node.lower] = [...ord, baseName(rec.key)]; persistMeta();
  render(); openDoc(rec.key); ed().focus();
}
async function moveSheet(rec, newPath) {
  if (newPath.toLowerCase() === rec.key) { if (newPath === rec.path) return; }
  else if (S.cache.has(newPath.toLowerCase())) { toast('Ya existe una hoja con ese nombre.'); return; }
  const oldKey = rec.key, oldDir = dirName(oldKey), newKey = newPath.toLowerCase();
  try {
    if (rec.rev) {
      if (!requireOnline()) return;
      persistLocal.flush(); await push(rec.key);
      const m = await S.backend.move(rec.path, newPath);
      rec.rev = m.rev || rec.rev; newPath = m.path || newPath;
    }
    S.cache.delete(oldKey); await files.del(oldKey);
    rec.key = newPath.toLowerCase(); rec.path = newPath;
    S.cache.set(rec.key, rec); await saveRec(rec);
    rekeyAll(oldKey, rec.key);
    // orden + objetivos
    const oldName = baseName(oldKey), newName = baseName(rec.key), newDir = dirName(rec.key);
    if (S.meta.order[oldDir]) S.meta.order[oldDir] = S.meta.order[oldDir].map(n => n === oldName && oldDir === newDir ? newName : n).filter(n => oldDir === newDir || n !== oldName);
    if (oldDir !== newDir) (S.meta.order[newDir] ||= []).push(newName);
    if (S.meta.goals[oldKey]) { S.meta.goals[rec.key] = S.meta.goals[oldKey]; delete S.meta.goals[oldKey]; }
    persistMeta(); render();
    if (rec.dirty) pushSoon();
  } catch (e) { handleError(e, 'No se pudo mover'); }
}
async function renameSheet(rec) {
  const suggestion = stripExt(baseName(rec.path)).startsWith('Hoja ') ? sanitize(titleOf(rec)) : stripExt(baseName(rec.path));
  const n = await ask('Nombre del archivo', suggestion, { ok: 'Renombrar' });
  if (!n) return;
  await moveSheet(rec, `${dirName(rec.path)}/${sanitize(n)}${extOf(rec.path)}`);
}
async function removeSheet(rec) {
  if (rec.rev) { if (!requireOnline()) return false; await S.backend.remove(rec.path); }
  S.cache.delete(rec.key); await files.del(rec.key); forgetKey(rec.key);
  delete S.meta.goals[rec.key]; persistMeta();
  log('info', `Eliminada: ${baseName(rec.path)}`);
  render(); return true;
}
async function deleteSheet(rec) {
  if (!await confirmDlg(`¿Eliminar «${esc(titleOf(rec))}»?<br><small>En Dropbox se puede recuperar durante 30 días (o 180, según el plan).</small>`)) return;
  try { await removeSheet(rec); } catch (e) { handleError(e, 'No se pudo eliminar'); }
}

// ───────────────────────── conflictos: comparar y resolver
const CONFLICT_RE = / \(conflicto [^)]*\)(?=\.[^.]+$)/i;
const isConflict = rec => CONFLICT_RE.test(baseName(rec.path));
function compareConflict(copy) {
  copy = S.cache.get(copy.key) || copy;
  const orig = S.cache.get(dirName(copy.key) + '/' + baseName(copy.key).replace(CONFLICT_RE, ''));
  if (!orig) { toast('No encuentro la hoja original de esta copia.'); return; }
  const parts = diffWordsWithSpace(orig.text, copy.text);
  const html = parts.map(p => p.added ? `<ins>${esc(p.value)}</ins>` : p.removed ? `<del>${esc(p.value)}</del>` : esc(p.value)).join('');
  const nA = parts.filter(p => p.added).length, nR = parts.filter(p => p.removed).length;
  const m = modal(`<h3>Comparar «${esc(titleOf(orig))}»</h3>
    <p class="hint"><del>Tachado</del>: solo en la versión actual (la del otro dispositivo) · <ins>Subrayado</ins>: solo en tu copia · ${nR + nA} diferencias</p>
    <div class="diff">${html}</div>
    <div class="btns"><button data-keep>Mantener ambas</button><span class="sp"></span><button data-theirs>Usar la versión actual</button><button data-mine class="primary">Usar mi copia</button></div>`, { cls: 'wide' });
  m.querySelector('[data-keep]').onclick = () => m.close();
  m.querySelector('[data-theirs]').onclick = async () => { m.close(); try { await removeSheet(copy); toast('Copia descartada.'); } catch (e) { handleError(e, 'Conflicto'); } };
  m.querySelector('[data-mine]').onclick = async () => {
    m.close();
    try {
      touch(orig, copy.text); await saveRec(orig); paneReplace(orig.key, orig.text); pushSoon();
      await removeSheet(copy); log('info', `Conflicto resuelto con la copia: ${baseName(orig.path)}`); toast('Se aplicó tu copia a la hoja original.');
    } catch (e) { handleError(e, 'Conflicto'); }
  };
}

// ───────────────────────── copia de seguridad (.zip)
function buildZip() {
  const files = {};
  for (const r of S.cache.values()) files[r.path.slice(S.root.length).replace(/^\//, '')] = [strToU8(r.text), { mtime: new Date(r.modified) }];
  files['.folio.json'] = strToU8(JSON.stringify(S.meta, null, 1));
  return zipSync(files, { level: 6 });
}
const backupName = () => `Folio ${stamp().replace(/(\d\d)(\d\d)$/, '$1$2')}.zip`;
async function backupNow(dest) {
  if (!S.cache.size) { toast('No hay hojas que copiar.'); return; }
  const zip = buildZip(), name = backupName();
  if (dest === 'download') { log('info', `Copia descargada: ${name}`); return deliver(name, new Blob([zip], { type: 'application/zip' })); }
  if (!requireOnline() || S.backend?.kind !== 'dropbox') { toast('La copia en Dropbox necesita conexión y modo Dropbox.'); return; }
  try {
    const m = await S.backend.write(`${S.root}/_Backups/${name}`, zip, null, { overwrite: true });
    localStorage.setItem('folio.lastBackup', Date.now());
    log('info', `Copia en Dropbox: ${m.path} (${(zip.length / 1024).toFixed(0)} KB)`);
    toast(`Copia guardada en ${m.path}`);
  } catch (e) { handleError(e, 'Copia de seguridad'); }
}
// Copia diaria automática en <raíz>/_Backups; se conservan las 14 más recientes.
async function maybeAutoBackup(entries) {
  if (!S.settings.autoBackup || S.backend?.kind !== 'dropbox' || !S.cache.size) return;
  if (Date.now() - (+localStorage.getItem('folio.lastBackup') || 0) < 864e5) return;
  try {
    const zip = buildZip(), name = backupName();
    await S.backend.write(`${S.root}/_Backups/${name}`, zip, null, { overwrite: true });
    localStorage.setItem('folio.lastBackup', Date.now());
    log('info', `Copia automática: ${name} (${(zip.length / 1024).toFixed(0)} KB)`);
    const bl = (rootLower() + '/_backups/');
    const old = entries.filter(e => e.type === 'file' && e.lower.startsWith(bl) && e.lower.endsWith('.zip')).sort((a, b) => b.lower.localeCompare(a.lower)).slice(13);
    for (const e of old) { await S.backend.remove(e.path); log('info', `Copia antigua eliminada: ${baseName(e.path)}`); }
  } catch (e) { log('warn', 'Copia automática fallida: ' + e.message); }
}

// ───────────────────────── cambios remotos casi instantáneos (longpoll de Dropbox)
let lpCtl = null;
async function startLongpoll() {
  if (lpCtl || S.backend?.kind !== 'dropbox' || !S.cursor) return;
  const ctl = lpCtl = new AbortController();
  log('info', 'Escuchando cambios remotos');
  try {
    let fails = 0;
    while (!ctl.signal.aborted && navigator.onLine && document.visibilityState === 'visible') {
      let r;
      try { r = await S.backend.longpoll(S.cursor, 120, ctl.signal); fails = 0; }
      catch (e) {
        if (ctl.signal.aborted) break;
        if (++fails >= 3) { log('warn', 'Longpoll desactivado tras 3 fallos: ' + e.message); break; }
        log('warn', 'Longpoll: ' + e.message); await sleep(15000); continue;
      }
      if (r.changes) { log('info', 'Cambio remoto detectado'); await sync(); }
      if (r.backoff) await sleep(r.backoff * 1000);
    }
  } finally { if (lpCtl === ctl) lpCtl = null; }
}
function stopLongpoll() { lpCtl?.abort(); lpCtl = null; }
function reorder(rec, delta) {
  const dir = dirName(rec.key), node = S.folders.get(dir); if (!node) return;
  if (S.settings.sort !== 'manual') { S.settings.sort = 'manual'; saveSettings(); }
  const names = orderedFiles(node, 'manual').map(r => baseName(r.key));
  const i = names.indexOf(baseName(rec.key)), j = delta === 'top' ? 0 : delta === 'bottom' ? names.length - 1 : i + delta;
  if (j < 0 || j >= names.length || i === j) return;
  names.splice(j, 0, names.splice(i, 1)[0]);
  S.meta.order[dir] = names; persistMeta(); render();
}
function pickFolder(title) {
  return new Promise(res => {
    let done = false;
    const rows = []; const walk = (n, d) => { rows.push(`<button class="pick" data-k="${esc(n.lower)}" style="padding-left:${12 + d * 16}px">${esc(n.name)}</button>`); n.children.forEach(c => walk(c, d + 1)); };
    walk(S.tree, 0);
    const m = modal(`<h3>${esc(title)}</h3><div class="picklist">${rows.join('')}</div><div class="btns"><button data-x>Cancelar</button></div>`, { onClose: () => { if (!done) res(null); } });
    m.querySelector('[data-x]').onclick = () => m.close();
    m.querySelector('.picklist').onclick = e => { const b = e.target.closest('[data-k]'); if (b) { done = true; res(S.folders.get(b.dataset.k)); m.close(); } };
  });
}
async function setGoal(key, isGroup) {
  const g = S.meta.goals[key] || {};
  const m = modal(`<h3>Objetivo ${isGroup ? 'del grupo' : 'de la hoja'}</h3><form class="grid">
    <label>Cantidad<input name="target" type="number" inputmode="numeric" min="0" value="${g.target || ''}" autofocus></label>
    <label>Unidad<select name="unit"><option value="words">palabras</option><option value="chars" ${g.unit === 'chars' ? 'selected' : ''}>caracteres</option></select></label>
    ${isGroup ? `<label>Fecha límite<input name="deadline" type="date" value="${g.deadline || ''}"></label>` : ''}
    <div class="btns"><button type="button" data-del class="danger">Quitar</button><span class="sp"></span><button type="button" data-x>Cancelar</button><button class="primary">Guardar</button></div></form>`);
  const f = m.querySelector('form');
  m.querySelector('[data-x]').onclick = () => m.close();
  m.querySelector('[data-del]').onclick = () => { delete S.meta.goals[key]; persistMeta(); render(); m.close(); };
  f.onsubmit = e => {
    e.preventDefault();
    const target = parseInt(f.target.value, 10);
    if (target > 0) S.meta.goals[key] = { target, unit: f.unit.value, ...(isGroup && f.deadline.value ? { deadline: f.deadline.value } : {}) };
    else delete S.meta.goals[key];
    persistMeta(); render(); m.close();
  };
}
async function showVersions(rec) {
  if (!rec.rev) { toast('Esta hoja aún no se ha sincronizado.'); return; }
  if (!requireOnline()) return;
  const m = modal(`<h3>Versiones de «${esc(titleOf(rec))}»</h3><div class="versions"><ul class="vlist"><li>Cargando…</li></ul><pre class="vview"></pre></div>
    <div class="btns"><button data-x>Cerrar</button><button class="primary" data-restore disabled>Restaurar esta versión</button></div>`, { cls: 'wide' });
  m.querySelector('[data-x]').onclick = () => m.close();
  let chosen = null;
  try {
    const revs = await S.backend.revisions(rec.path);
    const ul = m.querySelector('.vlist');
    ul.innerHTML = revs.map(v => `<li data-rev="${esc(v.rev)}">${new Date(v.modified).toLocaleString('es-ES')}<small>${v.size < 1024 ? v.size + " B" : (v.size / 1024).toFixed(1) + " KB"}</small></li>`).join('') || '<li>Sin versiones</li>';
    ul.onclick = async e => {
      const li = e.target.closest('[data-rev]'); if (!li) return;
      ul.querySelectorAll('li').forEach(x => x.classList.toggle('active', x === li));
      m.querySelector('.vview').textContent = 'Cargando…';
      const r = await S.backend.readRev(li.dataset.rev);
      chosen = r.text; m.querySelector('.vview').textContent = r.text;
      m.querySelector('[data-restore]').disabled = false;
    };
  } catch (e) { handleError(e, 'Versiones'); m.close(); }
  m.querySelector('[data-restore]').onclick = () => {
    if (chosen == null) return;
    if (S.current !== rec.key) openDoc(rec.key);
    S.noHist = true; ed().replace(chosen, true); S.noHist = false; m.close(); toast('Versión restaurada (puedes deshacer con ⌘Z).');
  };
}
function histChart() {
  const days = []; const d = new Date(); d.setDate(d.getDate() - 13);
  for (let i = 0; i < 14; i++) { days.push({ k: dayKey(d), lbl: d.toLocaleDateString('es-ES', { weekday: 'narrow' }), v: Math.max(0, HIST[dayKey(d)] || 0) }); d.setDate(d.getDate() + 1); }
  const g = S.settings.dailyGoal, max = Math.max(g || 0, ...days.map(x => x.v), 1);
  const bars = days.map(x => `<div class="hb${g && x.v >= g ? ' ok' : ''}" title="${x.k}: ${x.v} pal."><i style="height:${(x.v / max * 100).toFixed(0)}%"></i><span>${x.lbl}</span></div>`).join('');
  return `<h4 class="hh">Escritura diaria <small>(este dispositivo)</small></h4>
    <p class="hint">Hoy: ${Math.max(0, HIST[dayKey()] || 0).toLocaleString('es-ES')} palabras${g ? ` de ${g.toLocaleString('es-ES')}` : ''} · racha: ${streak()} días</p>
    <div class="hist">${g ? `<div class="hgoal" style="bottom:calc(18px + (100% - 18px) * ${(g / max).toFixed(3)})"></div>` : ''}${bars}</div>`;
}
// ───────────────────────── navegador de títulos
function outline(anchor) {
  const rec = S.cache.get(S.current); if (!rec) return;
  const starts = ed().lineStarts(), lines = rec.text.split('\n'), items = [];
  let inCode = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) inCode = !inCode;
    const m = !inCode && l.match(/^(#{1,6})\s+(.+)/);
    if (m) items.push({ label: '\u2003'.repeat(m[1].length - 1) + m[2].replace(/[*_`]/g, ''), run: () => { ed().select(starts[i], starts[i]); } });
  });
  if (!items.length) { toast('Esta hoja no tiene títulos (# …).'); return; }
  menu(anchor || $('[data-act=outline]'), items);
}
// ───────────────────────── unir y dividir hojas
function siblings(rec) { const node = S.folders.get(dirName(rec.key)); return node ? orderedFiles(node) : []; }
async function mergeNext(rec) {
  const sib = siblings(rec), next = sib[sib.indexOf(rec) + 1];
  if (!next) { toast('No hay una hoja siguiente en este grupo.'); return; }
  if (next.rev && !requireOnline()) return;
  if (!await confirmDlg(`¿Unir «${esc(titleOf(rec))}» con «${esc(titleOf(next))}»?<br><small>La segunda hoja se elimina (recuperable en Dropbox).</small>`, 'Unir')) return;
  try {
    const text = rec.text.replace(/\s*$/, '') + '\n\n' + next.text.replace(/^\s*/, '');
    touch(rec, text); await saveRec(rec); paneReplace(rec.key, text); pushSoon();
    await removeSheet(next); log('info', `Unidas: ${baseName(rec.path)} + ${baseName(next.path)}`); toast('Hojas unidas.');
  } catch (e) { handleError(e, 'Unir hojas'); }
}
async function splitAtCursor() {
  const rec = S.cache.get(S.current); if (!rec) return;
  const pos = ed().head(), head = rec.text.slice(0, pos).replace(/\s*$/, '') + '\n', tail = rec.text.slice(pos).replace(/^\s*/, '');
  if (!tail.trim()) { toast('Coloca el cursor donde quieres cortar (debe quedar texto después).'); return; }
  const first = tail.split('\n').find(l => l.trim()) || '';
  const base = sanitize(first.replace(/^#{1,6}\s*/, '').replace(/[*_`~>\[\]]/g, '')) || 'Hoja ' + stamp();
  const dir = dirName(rec.path), path = uniquePath(dir, base, extOf(rec.path));
  const nrec = { key: path.toLowerCase(), path, rev: null, text: tail, modified: Date.now(), dirty: true };
  S.noHist = true; ed().replace(head, true); S.noHist = false;
  S.cache.set(nrec.key, nrec); await saveRec(nrec);
  const names = siblings(rec).map(r => baseName(r.key)).filter(n => n !== baseName(nrec.key));
  names.splice(names.indexOf(baseName(rec.key)) + 1, 0, baseName(nrec.key));
  S.meta.order[dirName(rec.key)] = names; persistMeta();
  render(); pushSoon(); log('info', `Dividida: ${baseName(rec.path)} → ${baseName(path)}`);
  toast(`Hoja dividida: «${base}» va justo después.`);
}
function showStats() {
  const rec = S.cache.get(S.current); if (!rec) return;
  const t = rec.text, w = wc(rec);
  const sel = ed().selectionText();
  const row = (k, v) => `<tr><td>${k}</td><td>${typeof v === 'number' ? v.toLocaleString('es-ES') : v}</td></tr>`;
  const node = S.folders.get(dirName(rec.key));
  modal(`<h3>Estadísticas</h3><table class="stats">
    ${row('Palabras', w)}${row('Caracteres', t.length)}${row('Caracteres sin espacios', t.replace(/\s/g, '').length)}
    ${row('Frases', (t.match(/[^.!?…]+[.!?…]+/g) || []).length)}${row('Párrafos', t.split(/\n\s*\n/).filter(p => p.trim()).length)}
    ${row('Páginas (≈250 pal.)', Math.ceil(w / 250))}${row('Lectura', `${Math.max(1, Math.round(w / 230))} min`)}
    ${sel ? row('Selección', `${words(sel)} pal. · ${sel.length} car.`) : ''}
    ${node ? row(`Grupo «${esc(node.name)}»`, `${deepWords(node).toLocaleString('es-ES')} pal.`) : ''}
  </table>${histChart()}<div class="btns"><button data-x autofocus>Cerrar</button></div>`).querySelector('[data-x]').onclick = e => e.target.closest('.modal-wrap').close();
}

// ───────────────────────── grupos
async function newGroup(parentNode) {
  if (!requireOnline()) return;
  const parent = parentNode || (S.folders.get(S.settings.group) || S.tree);
  const n = await ask(`Nuevo grupo en «${parent.name}»`, '', { ok: 'Crear', placeholder: 'Nombre' });
  if (!n) return;
  try {
    const e = await S.backend.mkdir(`${parent.path}/${sanitize(n)}`);
    S.folderEntries.push(e); await kv.set('folders', S.folderEntries);
    S.settings.group = e.lower; saveSettings(); render();
  } catch (e) { handleError(e, 'No se pudo crear el grupo'); }
}
async function renameGroup(node, newPath) {
  if (!requireOnline()) return;
  try {
    persistLocal.flush(); await pushAll();
    const from = node.lower, m = await S.backend.move(node.path, newPath), to = m.lower || newPath.toLowerCase();
    const remap = k => k === from ? to : k.startsWith(from + '/') ? to + k.slice(from.length) : k;
    for (const key of [...S.cache.keys()].filter(k => k.startsWith(from + '/'))) {
      const r = S.cache.get(key); S.cache.delete(key); await files.del(key);
      r.key = remap(key); r.path = (m.path || newPath) + r.path.slice(node.path.length);
      S.cache.set(r.key, r); await saveRec(r); rekeyAll(key, r.key);
    }
    for (const sec of ['order', 'goals']) S.meta[sec] = Object.fromEntries(Object.entries(S.meta[sec]).map(([k, v]) => [remap(k), v]));
    S.collapsed = new Set([...S.collapsed].map(remap));
    if (S.settings.group && S.settings.group !== '*all' && S.settings.group !== '*recent') S.settings.group = remap(S.settings.group);
    saveSettings(); persistMeta(); await sync();
  } catch (e) { handleError(e, 'No se pudo mover el grupo'); }
}
async function deleteGroup(node) {
  if (node === S.tree) return;
  const n = deepFiles(node).length;
  if (!await confirmDlg(`¿Eliminar el grupo «${esc(node.name)}» y sus ${n} hojas?`)) return;
  if (!requireOnline()) return;
  try {
    await S.backend.remove(node.path);
    for (const k of [...S.cache.keys()]) if (k.startsWith(node.lower + '/')) { S.cache.delete(k); await files.del(k); forgetKey(k); }
    S.folderEntries = S.folderEntries.filter(f => f.lower !== node.lower && !f.lower.startsWith(node.lower + '/'));
    S.settings.group = rootLower(); saveSettings(); render();
  } catch (e) { handleError(e, 'No se pudo eliminar'); }
}

// ───────────────────────── exportar / compilar ("pegar hojas")
function compile(node, deepToo) {
  const sheets = deepToo ? deepFiles(node) : orderedFiles(node);
  const sep = { blank: '\n\n', stars: '\n\n* * *\n\n', rule: '\n\n---\n\n', page: '\n\n<div class="pb"></div>\n\n' }[S.settings.sep] || '\n\n';
  return sheets.map(r => stripC(r.text).trim()).join(sep) + '\n';
}
const HTML_CSS = `body{font:12pt/1.55 "Iowan Old Style","New York",Georgia,serif;max-width:36em;margin:2cm auto;padding:0 1em;color:#111;text-align:justify;hyphens:auto}
h1{font-size:1.6em;margin:2.2em 0 1em;text-align:center;break-before:page}h1:first-child{break-before:auto}h2{font-size:1.25em}
p{margin:0;text-indent:1.5em}h1+p,h2+p,h3+p,hr+p,blockquote+p,p:first-child{text-indent:0}
hr{border:0;text-align:center;margin:1.5em 0}hr:after{content:"* * *"}blockquote{font-style:italic;margin:1em 2em}.pb{break-after:page}
@page{margin:2.2cm}`;
async function deliver(name, blob, toDropbox) {
  if (toDropbox) {
    if (!requireOnline()) return;
    try { const m = await S.backend.write(`${S.root}/_Export/${name}`, await blob.text(), null, { overwrite: true }); toast(`Guardado en ${m.path}`); }
    catch (e) { handleError(e, 'Exportar'); }
    return;
  }
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
function exportDialog(node, singleRec) {
  node ||= S.folders.get(S.settings.group) || S.tree;
  const title = singleRec ? titleOf(singleRec) : node.name;
  const m = modal(`<h3>Exportar «${esc(title)}»</h3><form class="grid">
    ${singleRec ? '' : `<label class="chk"><input type="checkbox" name="deep" checked> Incluir subgrupos</label>
    <label>Separador entre hojas<select name="sep"><option value="blank">Línea en blanco</option><option value="stars">* * *</option><option value="rule">Línea horizontal</option><option value="page">Salto de página (PDF/HTML)</option></select></label>`}
    <label>Formato<select name="fmt"><option value="pdf">PDF / Imprimir</option><option value="md">Markdown (.md)</option><option value="html">HTML</option><option value="txt">Texto plano (.txt)</option></select></label>
    <label class="chk"><input type="checkbox" name="dbx"> Guardar en Dropbox (${esc(S.root)}/_Export) en lugar de compartir</label>
    <div class="btns"><button type="button" data-x>Cancelar</button><button class="primary" autofocus>Exportar</button></div></form>`);
  const f = m.querySelector('form');
  if (f.sep) f.sep.value = S.settings.sep;
  m.querySelector('[data-x]').onclick = () => m.close();
  f.onsubmit = e => {
    e.preventDefault();
    if (f.sep) { S.settings.sep = f.sep.value; saveSettings(); }
    const md = singleRec ? stripC(singleRec.text) : compile(node, f.deep.checked);
    const html = marked.parse(md);
    const name = sanitize(title) || 'export';
    const fmt = f.fmt.value, dbx = f.dbx.checked;
    m.close();
    if (fmt === 'pdf') return printHTML(html, name);
    if (fmt === 'md') return deliver(name + '.md', new Blob([md], { type: 'text/markdown' }), dbx);
    if (fmt === 'html') return deliver(name + '.html', new Blob([`<!doctype html><meta charset="utf-8"><title>${esc(name)}</title><style>${HTML_CSS}</style>${html}`], { type: 'text/html' }), dbx);
    const tmp = document.createElement('div'); tmp.innerHTML = html.replace(/<\/(p|h\d|li|blockquote)>/g, '$&\n\n');
    deliver(name + '.txt', new Blob([tmp.textContent.replace(/\n{3,}/g, '\n\n')], { type: 'text/plain' }), dbx);
  };
}
function printHTML(html, name) {
  const pa = $('#print'); pa.innerHTML = `<style>${HTML_CSS.replace(/body\{/, '#print{')}</style>${html}`;
  const t = document.title; document.title = name;
  setTimeout(() => { window.print(); document.title = t; }, 50);
}

// ───────────────────────── búsqueda rápida (⌘O)
function quickSearch() {
  const m = modal(`<input class="qs" placeholder="Buscar en todas las hojas…" autofocus autocomplete="off" spellcheck="false"><ul class="qres"></ul>`, { cls: 'search' });
  const inp = m.querySelector('input'), ul = m.querySelector('ul');
  let results = [], sel = 0;
  const run = () => {
    const q = fold(inp.value.trim());
    results = [];
    if (q.length >= 1) {
      for (const r of S.cache.values()) {
        const ttl = titleOf(r);
        const ft = (r._f ??= fold(r.text));
        const inTitle = fold(ttl).includes(q), pos = ft.indexOf(q);
        if (!inTitle && pos < 0) continue;
        let count = 0; for (let i = pos; i >= 0 && count < 999; i = ft.indexOf(q, i + q.length)) count++;
        results.push({ r, ttl, pos, count, score: (inTitle ? 1000 : 0) + count });
      }
      results.sort((a, b) => b.score - a.score || b.r.modified - a.r.modified);
      results = results.slice(0, 60);
    } else results = [...S.cache.values()].sort((a, b) => b.modified - a.modified).slice(0, 12).map(r => ({ r, ttl: titleOf(r), pos: -1, count: 0 }));
    sel = 0; draw();
  };
  const draw = () => {
    const qlen = inp.value.trim().length;
    ul.innerHTML = results.map((x, i) => {
      let snip = '';
      if (x.pos >= 0) {
        const a = Math.max(0, x.pos - 50), t = x.r.text;
        snip = (a ? '…' : '') + esc(t.slice(a, x.pos)) + '<mark>' + esc(t.slice(x.pos, x.pos + qlen)) + '</mark>' + esc(t.slice(x.pos + qlen, x.pos + qlen + 80));
      }
      return `<li class="${i === sel ? 'sel' : ''}" data-i="${i}"><div class="t">${esc(x.ttl)}<small>${esc(dirName(x.r.path).slice(S.root.length) || '/')}${x.count ? ` · ${x.count}×` : ''}</small></div>${snip ? `<div class="x">${snip.replace(/\n/g, ' ')}</div>` : ''}</li>`;
    }).join('') || `<li class="none">Sin resultados</li>`;
  };
  const go = i => {
    const x = results[i]; if (!x) return;
    m.close();
    const dir = dirName(x.r.key);
    if (S.folders.has(dir) && S.settings.group !== '*all' && S.settings.group !== '*recent') { S.settings.group = dir; saveSettings(); render(); }
    openDoc(x.r.key, x.pos >= 0 ? [x.pos, x.pos + inp.value.trim().length] : null);
  };
  inp.oninput = run;
  inp.onkeydown = e => {
    if (e.key === 'ArrowDown') { sel = Math.min(results.length - 1, sel + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { go(sel); e.preventDefault(); }
  };
  ul.onclick = e => { const li = e.target.closest('[data-i]'); if (li) go(+li.dataset.i); };
  run();
}

// ───────────────────────── ajustes / conexión
function settingsDialog(first = false) {
  const st = S.settings;
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const m = modal(`<h3>${first ? 'Bienvenido a Folio' : 'Ajustes'}</h3>
  ${first ? '<p class="lead">Editor Markdown para escritura larga, con tus archivos en Dropbox. Funciona sin conexión y sincroniza al volver.</p>' : ''}
  <form class="grid">
    <fieldset><legend>Almacenamiento</legend>
      <label>Modo<select name="mode"><option value="dropbox">Dropbox</option><option value="local">Solo este dispositivo (prueba)</option></select></label>
      <label>Carpeta raíz<input name="root" value="${esc(st.root)}" placeholder="/Escritura" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <div class="dbx">
        <label>App key de Dropbox<input name="appKey" value="${esc(st.appKey)}" placeholder="p. ej. a1b2c3d4e5f6g7h" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
        <p class="hint">Redirect URI a registrar en la consola de Dropbox:<br><code>${esc(redirectUri())}</code></p>
        <p class="acct">${hasToken() ? '● Conectado' : '○ No conectado'}<span class="who"></span></p>
        <div class="row"><button type="button" data-connect>${hasToken() ? 'Reconectar' : 'Conectar con Dropbox'}</button>
          <button type="button" data-paste>Pegar código</button>${hasToken() ? '<button type="button" data-logout class="danger">Desconectar</button>' : ''}</div>
        ${standalone ? '<p class="hint">En modo app (pantalla de inicio) Dropbox abre una hoja aparte: inicia sesión, copia el código que muestra y pulsa «Pegar código».</p>' : ''}
      </div>
    </fieldset>
    ${first ? '' : `<fieldset><legend>Datos</legend>
      <label class="chk"><input type="checkbox" name="autoBackup" ${st.autoBackup ? 'checked' : ''}> Copia diaria automática en ${esc(st.root || '/')}/_Backups (se guardan 14)</label>
      <div class="row"><button type="button" data-backup="download">Descargar copia .zip</button><button type="button" data-backup="dropbox">Copiar ahora en Dropbox</button><button type="button" data-log>Registro de sincronización</button></div>
    </fieldset>
    <fieldset><legend>Editor</legend>
      <label>Tema<select name="theme"><option value="auto">Automático</option><option value="light">Claro</option><option value="sepia">Sepia</option><option value="dark">Oscuro</option></select></label>
      <label>Tipografía<select name="font"><option value="serif">Serif (New York)</option><option value="sans">Sans (SF Pro)</option><option value="mono">Mono (SF Mono)</option><option value="duo">iA Writer Duo (si está instalada)</option></select></label>
      <label>Tamaño <output>${st.size}</output><input name="size" type="range" min="14" max="28" step="1" value="${st.size}"></label>
      <label>Ancho de línea <output>${st.measure}</output><input name="measure" type="range" min="24" max="60" step="1" value="${st.measure}"></label>
      <label>Interlineado <output>${st.lh}</output><input name="lh" type="range" min="1.2" max="2.2" step="0.05" value="${st.lh}"></label>
      <label class="chk"><input type="checkbox" name="autohide" ${st.autohide ? 'checked' : ''}> Ocultar la barra mientras escribo</label>
      <label class="chk"><input type="checkbox" name="smart" ${st.smart ? 'checked' : ''}> Tipografía automática (comillas según idioma, — y …)</label>
      <label>Objetivo diario (palabras, 0 = sin objetivo)<input name="dailyGoal" type="number" inputmode="numeric" min="0" step="50" value="${st.dailyGoal || 0}"></label>
      <label>Carpeta del diario<input name="diary" value="${esc(st.diary || 'Diario')}" autocapitalize="off" autocorrect="off"></label>
      <label>Idioma (corrector y comillas)<select name="lang"><option value="es">Español</option><option value="de">Deutsch</option><option value="en">English</option></select></label>
    </fieldset>`}
    <div class="btns"><span class="ver">Folio __VERSION__</span><span class="sp"></span>${first ? '' : '<button type="button" data-x>Cerrar</button>'}<button class="primary">${first ? 'Empezar' : 'Guardar'}</button></div>
  </form>`, { cls: 'settings' });
  const f = m.querySelector('form');
  f.mode.value = st.mode || 'dropbox';
  for (const k of ['theme', 'font', 'lang']) if (f[k]) f[k].value = st[k];
  const syncDbx = () => m.querySelector('.dbx').hidden = f.mode.value !== 'dropbox';
  f.mode.onchange = syncDbx; syncDbx();
  f.oninput = e => {
    const o = e.target.parentElement.querySelector('output'); if (o) o.textContent = e.target.value;
    if (['theme', 'font', 'size', 'measure', 'lh'].includes(e.target.name)) { st[e.target.name] = e.target.type === 'range' ? +e.target.value : e.target.value; applySettings(); saveSettings(); }
  };
  if (hasToken() && S.backend?.kind === 'dropbox') S.backend.account().then(a => { const w = m.querySelector('.who'); if (w) w.textContent = ' · ' + a.email; }).catch(() => {});
  m.querySelector('[data-x]')?.addEventListener('click', () => m.close());
  m.querySelectorAll('[data-backup]').forEach(b => b.onclick = () => backupNow(b.dataset.backup));
  m.querySelector('[data-log]')?.addEventListener('click', () => { m.close(); showLog(); });
  const commonSave = () => { st.root = normRoot(f.root.value) || ''; st.appKey = f.appKey.value.trim(); };
  m.querySelector('[data-connect]').onclick = async () => {
    commonSave(); if (!st.appKey) { toast('Introduce primero la App key.'); return; }
    st.mode = 'dropbox'; saveSettings();
    if (standalone) { const w = window.open('', '_blank'); const u = await authUrl(st.appKey, null); if (w) w.location.href = u; else location.href = u; m.close(); pasteCodeDialog(); }
    else location.href = await authUrl(st.appKey, redirectUri());
  };
  m.querySelector('[data-paste]').onclick = async () => {
    commonSave(); if (!st.appKey) { toast('Introduce primero la App key.'); return; }
    st.mode = 'dropbox'; saveSettings();
    const w = window.open('', '_blank'); const u = await authUrl(st.appKey, null); if (w) w.location.href = u; else location.href = u; m.close(); pasteCodeDialog();
  };
  m.querySelector('[data-logout]')?.addEventListener('click', async () => { logout(); m.close(); await switchScope(); });
  f.onsubmit = async e => {
    e.preventDefault(); commonSave();
    st.mode = f.mode.value;
    if (f.lang) st.lang = f.lang.value;
    if (f.autoBackup) st.autoBackup = f.autoBackup.checked;
    if (f.smart) st.smart = f.smart.checked;
    if (f.dailyGoal) st.dailyGoal = Math.max(0, parseInt(f.dailyGoal.value, 10) || 0);
    if (f.diary) st.diary = sanitize(f.diary.value) || 'Diario';
    renderToday();
    if (f.autohide) st.autohide = f.autohide.checked;
    saveSettings(); applySettings(); m.close();
    if (st.mode === 'dropbox' && !hasToken()) { toast('Pulsa «Conectar con Dropbox».'); settingsDialog(first); return; }
    await switchScope();
  };
}
function pasteCodeDialog() {
  ask('Pega el código de acceso que muestra Dropbox', '', { ok: 'Conectar', placeholder: 'código' }).then(async code => {
    if (!code) return;
    try { await finishAuth(S.settings.appKey, code); toast('Conectado a Dropbox.'); await switchScope(); }
    catch (e) { handleError(e, 'Autorización'); }
  });
}
async function handleAuthRedirect() {
  const p = new URLSearchParams(location.search);
  if (!p.has('code') && !p.has('error')) return;
  history.replaceState(null, '', location.pathname);
  if (p.has('error')) { toast('Dropbox: ' + (p.get('error_description') || p.get('error')), 6000); return; }
  try { await finishAuth(S.settings.appKey, p.get('code')); S.settings.mode = 'dropbox'; saveSettings(); toast('Conectado a Dropbox.'); }
  catch (e) { handleError(e, 'Autorización'); }
}
function makeBackend() {
  const st = S.settings;
  if (st.mode === 'local') return new LocalFS();
  if (st.mode === 'dropbox' && st.appKey && hasToken()) return new Dropbox(st.appKey);
  return null;
}
// La caché local pertenece a un "ámbito" (modo + app + raíz); si cambia, se vacía.
async function switchScope() {
  S.backend = makeBackend();
  const scope = `${S.settings.mode}|${S.settings.appKey}|${rootLower()}`;
  if ((await kv.get('scope')) !== scope) {
    const dirty = [...S.cache.values()].filter(r => r.dirty);
    if (dirty.length && !await confirmDlg(`Hay ${dirty.length} hoja(s) sin sincronizar en el ámbito anterior. ¿Descartarlas?`, 'Descartar')) return;
    await files.clear(); await kv.set('folders', []); await kv.set('meta', null);
    S.cache.clear(); S.folderEntries = []; S.meta = normMeta(); S.metaRev = null; S.metaDirty = false;
    S.settings.group = rootLower(); saveSettings();
    closeAll();
    await kv.set('scope', scope);
  }
  render();
  if (!S.backend) { settingsDialog(true); return; }
  await sync();
  if (!S.current) { const first = sheetsForGroup()[0]; if (first && !isNarrow()) openDoc(first.key); }
}

// ───────────────────────── eventos
function bindEvents() {
  document.addEventListener('click', e => {
    const actEl = e.target.closest('[data-act]');
    const act = actEl?.dataset.act;
    const row = e.target.closest('[data-key]');
    const key = row?.dataset.key;

    if (act === 'collapse' && key != null) { S.collapsed.has(key) ? S.collapsed.delete(key) : S.collapsed.add(key); localStorage.setItem('folio.collapsed', JSON.stringify([...S.collapsed])); renderTree(); return; }
    if (act === 'group-menu' && key != null) {
      const node = S.folders.get(key);
      menu(actEl, [
        { label: 'Nueva hoja aquí', run: () => { S.settings.group = key; saveSettings(); newSheet(); } },
        { label: 'Nuevo subgrupo…', run: () => newGroup(node) },
        { label: 'Objetivo del grupo…', run: () => setGoal(key, true) },
        { label: 'Exportar / compilar…', run: () => exportDialog(node) },
        '-',
        { label: 'Renombrar…', disabled: node === S.tree, run: async () => { const n = await ask('Nuevo nombre del grupo', node.name, { ok: 'Renombrar' }); if (n) renameGroup(node, `${dirName(node.path)}/${sanitize(n)}`); } },
        { label: 'Mover a…', disabled: node === S.tree, run: async () => { const t = await pickFolder('Mover grupo a'); if (t && t !== node && !t.lower.startsWith(node.lower + '/')) renameGroup(node, `${t.path}/${node.name}`); } },
        { label: 'Eliminar grupo', danger: true, disabled: node === S.tree, run: () => deleteGroup(node) },
      ]);
      return;
    }
    if (act === 'sheet-menu' && key != null) {
      const rec = S.cache.get(key);
      menu(actEl, [
        ...(isConflict(rec) ? [{ label: 'Comparar con el original…', run: () => compareConflict(rec) }, '-'] : []),
        { label: 'Subir', run: () => reorder(rec, -1) }, { label: 'Bajar', run: () => reorder(rec, 1) },
        { label: 'Al principio', run: () => reorder(rec, 'top') }, { label: 'Al final', run: () => reorder(rec, 'bottom') },
        '-',
        { label: 'Renombrar archivo…', run: () => renameSheet(rec) },
        { label: 'Mover a grupo…', run: async () => { const t = await pickFolder('Mover hoja a'); if (t) moveSheet(rec, `${t.path}/${baseName(rec.path)}`); } },
        { label: 'Unir con la siguiente', run: () => mergeNext(rec) },
        { label: 'Objetivo…', run: () => setGoal(key, false) },
        { label: 'Versiones…', run: () => showVersions(rec) },
        { label: 'Exportar…', run: () => exportDialog(null, rec) },
        '-',
        { label: 'Eliminar', danger: true, run: () => deleteSheet(rec) },
      ]);
      return;
    }
    if (row && row.classList.contains('grp')) {
      S.settings.group = key; saveSettings(); renderTree(); renderList();
      if (isNarrow() && S.settings.layout === 'all') setLayout('list');
      return;
    }
    if (row && row.classList.contains('sheet')) { openDoc(key); return; }

    const rec = S.cache.get(S.current);
    switch (act) {
      case 'settings': settingsDialog(); break;
      case 'sync': sync(); break;
      case 'new-group': newGroup(); break;
      case 'new-sheet': newSheet(); break;
      case 'search': quickSearch(); break;
      case 'compile': exportDialog(); break;
      case 'toggle-lib': setLayout(S.settings.layout === 'all' ? 'list' : 'all'); break;
      case 'toggle-panes': setLayout(S.settings.layout === 'editor' ? (S.prevLayout || (isNarrow() ? 'list' : 'all')) : (S.prevLayout = S.settings.layout, 'editor')); break;
      case 'scrim': setLayout('editor'); break;
      case 'focus': toggle('focus'); break;
      case 'split': toggleSplit(); break;
      case 'outline': outline(actEl); break;
      case 'today': showStats(); break;
      case 'link-scroll': S.settings.linkScroll = !S.settings.linkScroll; saveSettings(); applySettings(); toast(`Desplazamiento enlazado: ${S.settings.linkScroll ? 'sí' : 'no'}`, 1500); break;
      case 'theme': { const dark = document.documentElement.dataset.theme === 'dark'; S.settings.theme = dark ? 'light' : 'dark'; saveSettings(); applySettings(); break; }
      case 'reveal': document.body.classList.remove('writing'); break;
      case 'typewriter': toggle('typewriter'); break;
      case 'preview': togglePreview(); break;
      case 'stats': showStats(); break;
      case 'doc-menu': if (!rec) return; menu(actEl, [
        { label: 'Buscar y reemplazar', hint: '⌘F', run: () => ed().find() },
        { label: 'Ir a título…', hint: '⇧⌘O', run: () => outline() },
        { label: 'Insertar comentario', hint: '⇧⌘K', run: () => ed().comment() },
        { label: 'Dividir hoja en el cursor', run: splitAtCursor },
        { label: 'Unir con la siguiente', run: () => mergeNext(rec) },
        { label: 'Estadísticas', run: showStats },
        { label: 'Objetivo…', run: () => setGoal(rec.key, false) },
        { label: 'Versiones…', run: () => showVersions(rec) },
        { label: 'Exportar…', run: () => exportDialog(null, rec) },
        '-',
        { label: 'Renombrar archivo…', run: () => renameSheet(rec) },
        { label: 'Mover a grupo…', run: async () => { const t = await pickFolder('Mover hoja a'); if (t) moveSheet(rec, `${t.path}/${baseName(rec.path)}`); } },
        { label: 'Eliminar', danger: true, run: () => deleteSheet(rec) },
      ]); break;
    }
  });
  $('#sort').onchange = e => { S.settings.sort = e.target.value; saveSettings(); renderList(); };

  window.addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || document.querySelector('.modal-wrap')) return;
    const k = e.key.toLowerCase(), sh = e.shiftKey;
    const map = {
      '1': () => setLayout('all'), '2': () => setLayout('list'), '3': () => setLayout('editor'),
      'n': () => sh ? newGroup() : newSheet(), 'o': quickSearch, 'k': quickSearch, 's': sync, ',': settingsDialog,
      'e': () => sh && exportDialog(), 'i': () => sh && showStats(),
    };
    const shiftMap = { 'j': newDiaryEntry, 'k': () => S.current && ed().comment(), 'o': () => outline(), 'f': () => toggle('focus'), 't': () => toggle('typewriter'), 'p': togglePreview, 'd': toggleSplit, 'l': () => document.querySelector('[data-act=theme]').click() };
    if (k === '\\') { e.preventDefault(); toggleSplit(); return; }
    const fn = sh && shiftMap[k] ? shiftMap[k] : map[k];
    if (fn) { e.preventDefault(); e.stopPropagation(); fn(); }
  }, true);

  document.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' && document.body.classList.contains('writing') && Math.abs(e.movementX) + Math.abs(e.movementY) > 6) document.body.classList.remove('writing');
  });
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.cm-content')) document.body.classList.remove('writing'); });
  // ancho ajustable de los paneles laterales (arrastre, flechas, doble toque = restablecer)
  const LIM = { libw: [180, 420, 240], listw: [220, 520, 310] };
  const setW = (k, v) => { const [mn, mx] = LIM[k]; S.settings[k] = Math.round(Math.max(mn, Math.min(mx, v))); document.documentElement.style.setProperty('--' + k, S.settings[k] + 'px'); };
  document.querySelectorAll('.resizer').forEach(h => {
    const k = h.dataset.resize;
    let lastTap = 0, drag = null;
    const end = () => { if (!drag) return; drag = null; h.classList.remove('on'); document.body.classList.remove('resizing'); saveSettings(); };
    h.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      if (Date.now() - lastTap < 350) { setW(k, LIM[k][2]); saveSettings(); lastTap = 0; return; }
      lastTap = Date.now();
      try { h.setPointerCapture(e.pointerId); } catch {}
      drag = { x: e.clientX, w: S.settings[k] };
      h.classList.add('on'); document.body.classList.add('resizing');
    });
    h.addEventListener('pointermove', e => { if (drag) setW(k, drag.w + e.clientX - drag.x); });
    h.addEventListener('pointerup', end);
    h.addEventListener('lostpointercapture', end);
    // iOS: impedir que Safari interprete el gesto como desplazamiento o zoom (cancelaría el arrastre)
    h.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
    h.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
    h.addEventListener('keydown', e => {
      const d = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0;
      if (d) { e.preventDefault(); setW(k, S.settings[k] + d); saveSettings(); }
    });
  });
  const vv = window.visualViewport;
  const fitVV = () => document.documentElement.style.setProperty('--vh', (vv ? vv.height : innerHeight) + 'px');
  vv?.addEventListener('resize', fitVV); addEventListener('resize', fitVV); fitVV();

  addEventListener('online', () => sync());
  addEventListener('offline', () => { setStatus('offline'); stopLongpoll(); log('warn', 'Sin conexión'); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { persistLocal.flush(); pushAll(); stopLongpoll(); }
    else sync();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applySettings);
  setInterval(() => { if (!lpCtl && document.visibilityState === 'visible' && !S.cache.get(S.current)?.dirty) sync(); }, 90_000);
}
function toggle(k) { S.settings[k] = !S.settings[k]; saveSettings(); applySettings(); toast(`${k === 'focus' ? 'Modo foco' : 'Máquina de escribir'}: ${S.settings[k] ? 'sí' : 'no'}`, 1500); }
function togglePreview() {
  S.preview = !S.preview;
  document.body.classList.toggle('previewing', S.preview);
  $('#preview').hidden = !S.preview;
  if (S.preview) renderPreview(); else ed().focus();
}

// ───────────────────────── arranque
async function start() {
  applySettings();
  document.querySelectorAll('.pane-ed').forEach((el, i) => {
    const p = { el, key: null, ed: createEditor(el.querySelector('.ed-host'), { onChange: t => onChange(i, t), onSelection: st => onSelection(i, st) }) };
    el.addEventListener('focusin', () => setActive(i));
    el.addEventListener('pointerdown', () => setActive(i));
    P.push(p);
  });
  bindLinkedScroll(); setActiveClasses();
  document.querySelectorAll('[data-icon]').forEach(b => { b.insertAdjacentHTML('afterbegin', ICON[b.dataset.icon] || ''); });
  applySettings();
  bindEvents();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.storage?.persist?.();
  await handleAuthRedirect();

  for (const r of await files.all()) S.cache.set(r.key, r);
  S.folderEntries = (await kv.get('folders')) || [];
  const mm = await kv.get('meta');
  if (mm) { S.meta = normMeta(mm.meta); S.metaRev = mm.rev; S.metaDirty = !!mm.dirty; }
  if (!S.settings.group) S.settings.group = rootLower();
  render();
  const sp = JSON.parse(localStorage.getItem('folio.panes') || 'null') || { keys: [localStorage.getItem('folio.current')], active: 0 };
  [0, 1].forEach(i => { const k = sp.keys?.[i]; if (k && S.cache.has(k)) { S.active = i; openDoc(k); } });
  S.active = S.settings.split ? Math.min(1, sp.active || 0) : 0; setActiveClasses();
  syncHasDoc(); renderPaneHeads(); updateDocStats(); renderToday();
  if (!S.settings.mode) { settingsDialog(true); return; }
  await switchScope();
}
start();
