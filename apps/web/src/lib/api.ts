import type { VideoRecord } from '@platform/shared';

async function errorMessage(response: Response) {
  try {
    const body = await response.json() as { message?: string | string[] };
    if (typeof body.message === 'string' && /[\u3400-\u9fff]/.test(body.message)) return body.message;
  } catch { /* The proxy may respond with HTML. */ }
  return response.status === 413 ? '视频最大支持 100 MiB。' : '服务暂时无法处理此操作，请稍后重试。';
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const { method = 'GET', body, signal } = options;
  const headers = new Headers();
  if (method !== 'GET') headers.set('X-Frame-Request', '1');
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal, cache: 'no-store' });
  } catch {
    throw new Error('无法连接服务，请检查服务状态后重试。');
  }
  if (!response.ok) throw new Error(await errorMessage(response));
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function uploadSource(id: string, file: File, type: string, progress: (percent: number) => void) {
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
      if (!response.ok) { reject(new Error(await errorMessage(response))); return; }
      try { resolve(await response.json() as VideoRecord); }
      catch { reject(new Error('未能确认提交结果，请在我的作品中查看。')); }
    };
    request.onerror = () => reject(new Error('上传连接中断，请重试。'));
    request.ontimeout = () => reject(new Error('上传超时，请查看我的作品或重试。'));
    request.send(file);
  });
}
