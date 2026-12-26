import type { Permission, Role } from '../../shared/permissions.ts';

export interface SessionInfo {
  stage: 'code' | 'password' | 'enrol' | 'full' | null;
  csrf: string;
  user: { id: number; username: string; displayName: string; role: Role; hasAuthenticator: boolean; needsAuthenticator: boolean } | null;
  permissions: Permission[];
  idleMinutes?: number;
}
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;
  constructor(message: string, status: number, code: string, fields: Record<string, string> = {}) {
    super(message);
    this.status = status; this.code = code; this.fields = fields;
  }
}

let csrf = '';
async function send<T>(path: string, method: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let r: Response;
  const photo = body instanceof Blob ? body : null;
  try {
    r = await fetch('/api' + path, {
      method, signal, headers: method === 'GET' ? {} : { 'Content-Type': photo?.type || 'application/json', 'X-CSRF-Token': csrf },
      ...(method === 'GET' ? {} : { body: photo ?? JSON.stringify(body ?? {}) }),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError('Could not reach the server. Check the connection and try again.', 0, 'offline');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(data.error ?? 'Something went wrong. Please try again.', r.status, data.code ?? 'server', data.fields);
  if (typeof data.csrf === 'string') csrf = data.csrf;
  return data as T;
}
export const getSession = () => send<SessionInfo>('/session', 'GET', undefined);

export async function api<T = { ok: true }>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  if (method !== 'GET' && !csrf) await getSession();
  try {
    return await send<T>(path, method, body, signal);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.code === 'csrf') { await getSession(); return send<T>(path, method, body, signal); }
    if (e.code === 'signed_out') window.dispatchEvent(new Event('signed-out'));
    throw e;
  }
}
