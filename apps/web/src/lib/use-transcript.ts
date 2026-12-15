'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from './api';

type Transcript = { status: 'ready' | 'processing' | 'idle' | 'failed'; message?: string; cloud?: boolean;
  stage?: string; completed?: number; total?: number };
const stages: Record<string, string> = { queued: '准备生成字幕', downloading: '读取原片', extracting: '提取音频', transcribing: '识别语音', saving: '保存字幕' };

export function useTranscript(id: string, enabled: boolean, canCreate: boolean) {
  const path = '/videos/' + id + '/transcript';
  const [status, setStatus] = useState<Transcript>();
  const [pending, setPending] = useState(false);
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const track = useRef<HTMLTrackElement>(null);

  useEffect(() => {
    if (!enabled || (status && status.status !== 'processing')) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<Transcript>(path, { signal: controller.signal }).then(data => {
        if (!controller.signal.aborted) setStatus(data);
      }).catch(() => {
        if (!controller.signal.aborted && status) setError('无法获取字幕进度，请刷新页面。');
      });
    }, status ? 5000 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [path, enabled, status]);

  const ready = status?.status === 'ready';
  useEffect(() => {
    if (track.current) track.current.track.mode = show ? 'showing' : 'disabled';
  }, [ready, show]);

  async function start() {
    if (pending || !canCreate) return;
    if (status?.cloud && !window.confirm('生成字幕会把本视频音频发送至 OpenAI Whisper，可能产生费用。继续吗？')) return;
    setPending(true);
    setError('');
    try {
      setStatus(await api<Transcript>(path, { method: 'POST' }));
      setShow(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法生成字幕。');
    } finally {
      setPending(false);
    }
  }

  return {
    track, show, toggle: () => setShow(value => !value),
    src: ready ? '/api' + path + '/captions.vtt' : undefined,
    canStart: canCreate && (status?.status === 'idle' || status?.status === 'failed'),
    pending, start,
    message: error || (status?.status === 'processing' ? (stages[status.stage ?? ''] || '正在生成字幕') +
      (status.total ? `（${status.completed ?? 0}/${status.total}）` : '') + '…' : canCreate ? status?.message : ''),
  };
}
