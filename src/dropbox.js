// Cliente Dropbox mínimo (HTTP API v2) con OAuth 2 PKCE, sin secreto ni servidor.
import { StorageError, ConflictError, AuthError } from './errors.js';

const API = 'https://api.dropboxapi.com/2';
const CONTENT = 'https://content.dropboxapi.com/2';
const TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token';
const TK = 'folio.token';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// Dropbox-API-Arg debe ser ASCII: escapar todo lo que no lo sea (ñ, á, …)
const arg = o => JSON.stringify(o).replace(/[\u007f-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

export function redirectUri() { return location.origin + location.pathname; }

export async function authUrl(appKey, redirect) {
  const rnd = new Uint8Array(48); crypto.getRandomValues(rnd);
  const verifier = b64url(rnd);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const p = new URLSearchParams({
    client_id: appKey, response_type: 'code', code_challenge: challenge,
    code_challenge_method: 'S256', token_access_type: 'offline',
  });
  if (redirect) p.set('redirect_uri', redirect);
  localStorage.setItem('folio.pkce', JSON.stringify({ verifier, redirect: redirect || null }));
  return 'https://www.dropbox.com/oauth2/authorize?' + p;
}

async function tokenReq(params) {
  const r = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams(params) });
  const body = await r.text();
  if (!r.ok) {
    if (r.status === 400 || r.status === 401) throw new AuthError('Dropbox rechazó la autorización: ' + body);
    throw new StorageError(r.status, body);
  }
  return JSON.parse(body);
}
function saveToken(t, prev) {
  const tok = {
    access_token: t.access_token,
    refresh_token: t.refresh_token || prev?.refresh_token,
    expires_at: Date.now() + (t.expires_in || 14400) * 1000,
  };
  localStorage.setItem(TK, JSON.stringify(tok));
  return tok;
}
export async function finishAuth(appKey, code) {
  const pk = JSON.parse(localStorage.getItem('folio.pkce') || 'null');
  if (!pk) throw new Error('No hay un inicio de sesión pendiente. Pulsa «Conectar» de nuevo.');
  const params = { grant_type: 'authorization_code', code: code.trim(), client_id: appKey, code_verifier: pk.verifier };
  if (pk.redirect) params.redirect_uri = pk.redirect;
  const t = await tokenReq(params);
  localStorage.removeItem('folio.pkce');
  return saveToken(t);
}
export function hasToken() { return !!localStorage.getItem(TK); }
export function logout() { localStorage.removeItem(TK); }

export class Dropbox {
  constructor(appKey) { this.appKey = appKey; this.kind = 'dropbox'; }
  async token() {
    const t = JSON.parse(localStorage.getItem(TK) || 'null');
    if (!t) throw new AuthError('No conectado a Dropbox.');
    if (Date.now() < t.expires_at - 60000) return t.access_token;
    if (!t.refresh_token) throw new AuthError();
    if (!this._refreshing) {
      this._refreshing = tokenReq({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: this.appKey })
        .then(n => saveToken(n, t).access_token)
        .finally(() => { this._refreshing = null; });
    }
    return this._refreshing;
  }
  expire() {
    const t = JSON.parse(localStorage.getItem(TK) || 'null');
    if (t) { t.expires_at = 0; localStorage.setItem(TK, JSON.stringify(t)); }
  }
  async req(url, init) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const headers = { ...(init.headers || {}), Authorization: 'Bearer ' + await this.token() };
      let r;
      try { r = await fetch(url, { ...init, headers, signal: AbortSignal.timeout?.(60000) }); }
      catch (e) { if (attempt < 2) { await sleep(800 * (attempt + 1)); continue; } throw e; }
      if (r.ok) return r;
      if (r.status === 401 && attempt === 0) { this.expire(); continue; }
      if (r.status === 401) throw new AuthError();
      if (r.status === 429 || r.status >= 500) { await sleep((+r.headers.get('Retry-After') || 2 ** attempt) * 1000); continue; }
      const body = await r.text();
      let summary = body;
      try { summary = JSON.parse(body).error_summary || body; } catch {}
      throw new StorageError(r.status, summary);
    }
    throw new StorageError(0, 'Demasiados reintentos');
  }
  async rpc(ep, body) {
    const r = await this.req(API + ep, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? null) });
    return r.json();
  }
  static norm(e) {
    return { type: e['.tag'], path: e.path_display, lower: e.path_lower, rev: e.rev, modified: e.server_modified, size: e.size };
  }
  async account() { return this.rpc('/users/get_current_account', null); }
  async list(root) {
    let res = await this.rpc('/files/list_folder', { path: root, recursive: true, include_deleted: false, limit: 2000 });
    const out = [...res.entries];
    while (res.has_more) {
      res = await this.rpc('/files/list_folder/continue', { cursor: res.cursor });
      out.push(...res.entries);
    }
    const list = out.filter(e => e['.tag'] !== 'deleted').map(Dropbox.norm);
    list.cursor = res.cursor;
    return list;
  }
  async read(path) {
    const r = await this.req(CONTENT + '/files/download', { method: 'POST', headers: { 'Dropbox-API-Arg': arg({ path }) } });
    let meta = {};
    try { meta = JSON.parse(r.headers.get('Dropbox-API-Result') || '{}'); } catch {}
    const text = new TextDecoder('utf-8').decode(await r.arrayBuffer());
    return { text, rev: meta.rev, modified: meta.server_modified, path: meta.path_display };
  }
  async write(path, text, rev, opts = {}) {
    const mode = opts.overwrite ? 'overwrite' : rev ? { '.tag': 'update', update: rev } : 'add';
    try {
      const r = await this.req(CONTENT + '/files/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': arg({ path, mode, autorename: !!opts.autorename, mute: true, strict_conflict: !!rev && !opts.overwrite }),
        },
        body: typeof text === 'string' ? new TextEncoder().encode(text) : text,
      });
      const m = await r.json();
      return { rev: m.rev, path: m.path_display, lower: m.path_lower, modified: m.server_modified };
    } catch (e) {
      if (e instanceof StorageError && /conflict/.test(e.summary)) throw new ConflictError(e.summary);
      throw e;
    }
  }
  async mkdir(path) { return Dropbox.norm({ '.tag': 'folder', ...(await this.rpc('/files/create_folder_v2', { path, autorename: false })).metadata }); }
  async move(from, to) {
    const r = await this.rpc('/files/move_v2', { from_path: from, to_path: to, autorename: false, allow_ownership_transfer: false });
    return Dropbox.norm(r.metadata['.tag'] ? r.metadata : { '.tag': 'file', ...r.metadata });
  }
  async remove(path) { return this.rpc('/files/delete_v2', { path }); }
  // Notificación de cambios (sin token: la API de longpoll no lo admite)
  async longpoll(cursor, timeout, signal) {
    const r = await fetch('https://notify.dropboxapi.com/2/files/list_folder/longpoll', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cursor, timeout }), signal,
    });
    if (!r.ok) throw new StorageError(r.status, await r.text());
    return r.json();
  }
  async revisions(path) {
    const r = await this.rpc('/files/list_revisions', { path, mode: 'path', limit: 50 });
    return r.entries.map(e => ({ rev: e.rev, modified: e.server_modified, size: e.size }));
  }
  async readRev(rev) { return this.read('rev:' + rev); }
}
