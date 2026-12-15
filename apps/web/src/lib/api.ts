import type { VideoRecord } from '@platform/shared';
import { sessionExpiredEvent } from './auth-navigation';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

let refreshInFlight: Promise<void> | undefined;

function refreshSession() {
  refreshInFlight ??= fetch('/api/auth/refresh', {
    method: 'POST', headers: { 'X-Frame-Request': '1' }, cache: 'no-store',
  }).then(async (response) => {
    if (!response.ok && response.status !== 401) throw new ApiError(await errorMessage(response), response.status);
  }).catch((error) => {
    if (error instanceof ApiError) throw error;
    throw new Error('无法刷新会话，请检查网络后重试。');
  }).finally(() => { refreshInFlight = undefined; });
  return refreshInFlight;
}

async function errorMessage(response: Response) {
  try {
    const body = await response.json() as { message?: string | string[] };
    if (typeof body.message === 'string' && /[\u3400-\u9fff]/.test(body.message)) return body.message;
  } catch { /* The proxy may respond with HTML. */ }
  return response.status === 413 ? '视频最大支持 100 MiB。' : '服务暂时无法处理此操作，请稍后重试。';
}

type RequestOptions = { method?: string; body?: unknown; signal?: AbortSignal };

async function requestApi(path: string, options: RequestOptions): Promise<Response> {
  const { method = 'GET', body, signal } = options;
  const binary = body instanceof Blob;
  const headers = new Headers();
  if (method !== 'GET') headers.set('X-Frame-Request', '1');
  if (body !== undefined) headers.set('Content-Type', binary ? body.type : 'application/json');
  const send = async () => {
    try {
      return await fetch(`/api${path}`, {
        method, headers, body: binary ? body : body === undefined ? undefined : JSON.stringify(body), signal, cache: 'no-store',
      });
    } catch {
      throw new Error('无法连接服务，请检查服务状态后重试。');
    }
  };
  if (path === '/auth/logout' && refreshInFlight) await refreshInFlight.catch(() => {});
  let response = await send();
  const usesSession = !path.startsWith('/auth/') || path === '/auth/me' || path.startsWith('/auth/me/');
  if (response.status === 401 && usesSession && !signal?.aborted) {
    await refreshSession();
    response = await send();
    if (response.status === 401 && !signal?.aborted) window.dispatchEvent(new Event(sessionExpiredEvent));
  }
  if (!response.ok) throw new ApiError(await errorMessage(response), response.status);
  return response;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await requestApi(path, options);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export type KnowledgeCitation = { id: string; number: number; title: string; section: string; excerpt: string; source: string; url: string; cited?: boolean };
export async function streamYoho(body: unknown, signal: AbortSignal, update: (text: string) => void) {
  const response = await requestApi('/ai/stream', { method: 'POST', body, signal });
  if (!response.body) throw new Error('未收到回复，请重试。');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let text = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += chunk.value;
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === 'done' && (event.mode === 'ai' || event.mode === 'echo' || event.mode === 'account') && text.trim()) {
          return { text: typeof event.text === 'string' ? event.text : text,
            citations: (Array.isArray(event.citations) ? event.citations : []) as KnowledgeCitation[],
            mode: event.mode as 'ai' | 'echo' | 'account' };
        }
        if (event.type !== 'delta' || typeof event.text !== 'string') throw new Error();
        text += event.text;
        update(text);
      }
    }
  } catch {
    throw new Error('回复中断，请重试。');
  } finally {
    await reader.cancel().catch(() => {});
  }
  throw new Error('回复不完整，请重试。');
}

export async function uploadSource(id: string, file: File, type: string, progress: (percent: number) => void) {
  try { return await putSource(id, file, type, progress); }
  catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    await refreshSession();
    try { return await putSource(id, file, type, progress); }
    catch (retryError) {
      if (retryError instanceof ApiError && retryError.status === 401) window.dispatchEvent(new Event(sessionExpiredEvent));
      throw retryError;
    }
  }
}

function putSource(id: string, file: File, type: string, progress: (percent: number) => void) {
  return new Promise<VideoRecord>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', `/api/videos/${id}/source`);
    request.setRequestHeader('X-Frame-Request', '1');
    request.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    request.setRequestHeader('Content-Type', type);
    request.timeout = 300_000;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(Math.round(event.loaded / event.total * 100));
    };
    request.onload = async () => {
      const response = new Response(request.responseText, { status: request.status });
      if (!response.ok) { reject(new ApiError(await errorMessage(response), response.status)); return; }
      try { resolve(await response.json() as VideoRecord); }
      catch { reject(new Error('未能确认提交结果，请在我的作品中查看。')); }
    };
    request.onerror = () => reject(new Error('上传连接中断，请重试。'));
    request.ontimeout = () => reject(new Error('上传超时，请查看我的作品或重试。'));
    request.send(file);
  });
}
