import type { GitHubBackupConfig } from './types';

/**
 * Minimal GitHub REST client for storing backups as files in a private repo.
 * Each day gets one file, backups/YYYY-MM-DD.json, overwritten as the day goes on;
 * the repo's commit history keeps every earlier version as well.
 */
const API = 'https://api.github.com';
export const BACKUP_DIR = 'backups';

export class GitHubError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}

type Conn = Pick<GitHubBackupConfig, 'owner' | 'repo' | 'token'>;

const headers = (token: string, raw = false): HeadersInit => ({
  Authorization: `Bearer ${token}`,
  Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
});

const explain = (status: number, what: string): string => {
  if (status === 401) return 'GitHub rejected the token. It may be mistyped, expired or revoked.';
  if (status === 403) return `The token isn't allowed to ${what}. Give it "Contents: Read and write" on this repository.`;
  if (status === 404) return 'Repository not found. Check the name, and that the token was given access to it.';
  if (status === 409) return 'The repository changed during the backup. It will retry next time.';
  if (status === 422) return 'GitHub refused the file. Try again in a moment.';
  return `GitHub returned an error (${status}).`;
};

async function gh(conn: Conn, path: string, init: RequestInit = {}, raw = false): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(`${API}${path}`, { ...init, cache: 'no-store', headers: { ...headers(conn.token, raw), ...(init.headers ?? {}) } });
  } catch {
    throw new GitHubError('Could not reach GitHub. Check your connection.');
  }
  return r;
}

const repoPath = (c: Conn) => `/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}`;

/** Accepts "owner/repo", "github.com/owner/repo" or a full URL. */
export function parseRepo(input: string): { owner: string; repo: string } | null {
  const m = input.trim().replace(/\.git$/, '').match(/(?:github\.com[/:])?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/?$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}

export interface RepoCheck { private: boolean; canWrite: boolean; fullName: string }

export async function checkRepo(conn: Conn): Promise<RepoCheck> {
  const r = await gh(conn, repoPath(conn));
  if (!r.ok) throw new GitHubError(explain(r.status, 'read this repository'), r.status);
  const j = await r.json();
  return { private: !!j.private, canWrite: !!j.permissions?.push, fullName: j.full_name };
}

/** UTF-8 safe base64. */
export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function putFile(conn: Conn, path: string, content: string, message: string): Promise<void> {
  const url = `${repoPath(conn)}/contents/${path}`;
  // An existing file must be updated with its current sha.
  const existing = await gh(conn, url);
  let sha: string | undefined;
  if (existing.ok) sha = (await existing.json()).sha;
  else if (existing.status !== 404) throw new GitHubError(explain(existing.status, 'read files'), existing.status);
  const r = await gh(conn, url, { method: 'PUT', body: JSON.stringify({ message, content: toBase64(content), sha }) });
  if (!r.ok) throw new GitHubError(explain(r.status, 'write files'), r.status);
}

export interface RemoteBackup { name: string; path: string; size: number; date: string }

export async function listBackups(conn: Conn): Promise<RemoteBackup[]> {
  const r = await gh(conn, `${repoPath(conn)}/contents/${BACKUP_DIR}`);
  if (r.status === 404) return [];
  if (!r.ok) throw new GitHubError(explain(r.status, 'read files'), r.status);
  const items: { name: string; path: string; size: number; type: string }[] = await r.json();
  return items
    .filter((i) => i.type === 'file' && /^\d{4}-\d{2}-\d{2}\.json$/.test(i.name))
    .map((i) => ({ name: i.name, path: i.path, size: i.size, date: i.name.slice(0, 10) }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

export async function downloadFile(conn: Conn, path: string): Promise<string> {
  const r = await gh(conn, `${repoPath(conn)}/contents/${path}`, {}, true);
  if (!r.ok) throw new GitHubError(explain(r.status, 'read files'), r.status);
  return r.text();
}

/** Fast, stable content hash (FNV-1a, 53-bit) used only to detect changes. */
export function contentHash(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return ((h2 >>> 0) & 0x1fffff).toString(16).padStart(6, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

/** null if the file doesn't exist. */
export async function readFileIfExists(conn: Conn, path: string): Promise<string | null> {
  const r = await gh(conn, `${repoPath(conn)}/contents/${path}`, {}, true);
  if (r.status === 404) return null;
  if (!r.ok) throw new GitHubError(explain(r.status, 'read files'), r.status);
  return r.text();
}

export type TokenExpiry = { state: 'unknown' } | { state: 'ok' | 'soon' | 'expired'; days: number; date: string };
export const TOKEN_WARN_DAYS = 14;

/** Days until the token expires (it stops working at the start of that day, UTC). */
export function tokenExpiry(expiresAt: string | undefined, now = Date.now()): TokenExpiry {
  if (!expiresAt || !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) return { state: 'unknown' };
  const days = Math.ceil((Date.parse(`${expiresAt}T00:00:00Z`) - now) / 86400000);
  return { state: days <= 0 ? 'expired' : days <= TOKEN_WARN_DAYS ? 'soon' : 'ok', days, date: expiresAt };
}

/** UTF-8 safe base64 decode. */
export function fromBase64(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export interface VersionedFile { text: string; sha: string }

/** A file with its version (sha), or null if it doesn't exist. */
export async function readVersioned(conn: Conn, path: string): Promise<VersionedFile | null> {
  const url = `${repoPath(conn)}/contents/${path}`;
  const r = await gh(conn, url);
  if (r.status === 404) return null;
  if (!r.ok) throw new GitHubError(explain(r.status, 'read files'), r.status);
  const j = await r.json();
  // Files over 1 MB come without content in this response.
  if (j.encoding === 'base64' && j.content) return { text: fromBase64(j.content), sha: j.sha };
  const raw = await gh(conn, url, {}, true);
  if (!raw.ok) throw new GitHubError(explain(raw.status, 'read files'), raw.status);
  return { text: await raw.text(), sha: j.sha };
}

export class VersionConflict extends GitHubError {}

/**
 * Write a file only if it is still at version `sha` (undefined: only if it doesn't exist yet).
 * Throws VersionConflict when another device wrote first. Returns the new version.
 */
export async function writeVersioned(conn: Conn, path: string, content: string, message: string, sha: string | undefined): Promise<string> {
  const r = await gh(conn, `${repoPath(conn)}/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message, content: toBase64(content), sha }) });
  if (r.status === 409 || r.status === 422) throw new VersionConflict('Another device saved at the same time.', r.status);
  if (!r.ok) throw new GitHubError(explain(r.status, 'write files'), r.status);
  return (await r.json()).content.sha;
}
