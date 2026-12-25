export class StorageError extends Error {
  constructor(status, summary) { super(summary || ('HTTP ' + status)); this.status = status; this.summary = summary || ''; }
  get notFound() { return /not_found/.test(this.summary); }
}
export class ConflictError extends StorageError { constructor(s) { super(409, s || 'path/conflict'); } }
export class AuthError extends Error { constructor(m) { super(m || 'Sesión de Dropbox caducada: vuelve a conectar.'); this.auth = true; } }
