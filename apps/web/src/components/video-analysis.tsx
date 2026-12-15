'use client';

import { useEffect, useState } from 'react';
import { useAccount } from '@/lib/account';
import { api, ApiError } from '@/lib/api';
import styles from './video-analysis.module.css';

type Reference = { startMs: number; endMs: number };
type Point = { text: string; references: Reference[] };
type Summary = { overview: string; knowledgePoints: Point[];
  chapters: { id: string; title: string; summary: string; startMs: number; endMs: number; keyPoints: Point[] }[] };
type State = { status: 'idle' | 'processing' | 'failed' | 'ready'; summary?: Summary; message?: string;
  stage?: string; completed?: number; total?: number };
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

export function VideoAnalysis({ id }: { id: string }) {
  const { user } = useAccount();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>();
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);
  const [pending, setPending] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!open || state?.status === 'ready' || state?.status === 'failed' || state?.status === 'idle') return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<State>(`/videos/${id}/summary`, { signal: controller.signal }).then(value => {
        if (!controller.signal.aborted) { setState(value); setMissing(false); setError(''); }
      }).catch(cause => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 409) setMissing(true);
        else setError(cause instanceof Error ? cause.message : '暂时无法读取视频总结。');
      });
    }, state?.status === 'processing' ? 3000 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [id, open, state, attempt]);
  async function generate() {
    if (!user || pending) return;
    setPending(true); setError('');
    try {
      const next = await api<State>(`/videos/${id}/summary`, { method: 'POST' });
      setState(next.status === 'ready' ? await api<State>(`/videos/${id}/summary`) : next);
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : '暂时无法生成视频总结。'); }
    finally { setPending(false); }
  }
  const seek = (ms: number) => window.dispatchEvent(new CustomEvent('soraplay:video-seek', { detail: { id, ms } }));
  const summary = state?.summary;
  return <details className={styles.panel} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>视频总结 <span>摘要 · 章节 · 知识点</span></summary>
    <div className={styles.content}>
      {!state && !missing && !error && <p role="status">正在读取视频总结…</p>}
      {missing && <p>请先生成字幕。字幕就绪后可生成视频总结。</p>}
      {state?.status === 'processing' && <p role="status">{state.stage === 'saving' ? '正在保存总结' : '正在整理视频内容'}
        {state.total ? `（${state.completed ?? 0}/${state.total}）` : ''}…</p>}
      {(state?.status === 'idle' || state?.status === 'failed') && <>
        <p>{state.message || '根据完整可用字幕整理视频内容，首次生成需要一些时间。'}</p>
        {user ? <button className="text-link" type="button" disabled={pending} onClick={generate}>
          {pending ? '正在提交…' : state.status === 'failed' ? '重新生成总结' : '生成视频总结'}</button> : <p>登录后可生成视频总结。</p>}
      </>}
      {summary && <>
        <p>{summary.overview}</p>
        <h4>章节</h4>
        {summary.chapters.map(chapter => <div className={styles.chapter} key={chapter.id}>
          <button type="button" className="text-link" onClick={() => seek(chapter.startMs)}>{clock(chapter.startMs)} · {chapter.title}</button>
          <p>{chapter.summary}</p>
        </div>)}
        <h4>知识点</h4>
        <ul>{summary.knowledgePoints.map((point, i) => <li key={i}>{point.text}{' '}
          {point.references.map((ref, j) => <button key={j} type="button" className="text-link" onClick={() => seek(ref.startMs)}
            aria-label={`跳到 ${clock(ref.startMs)}`}>{clock(ref.startMs)}</button>)}
        </li>)}</ul>
        <small>依据可用字幕整理，未分析全部画面。可点击时间返回原片核对。</small>
      </>}
      {error && <p role="alert">{error}</p>}
      {(missing || error) && <button className="text-link" type="button" onClick={() => { setState(undefined); retry(n => n + 1); }}>重新检查</button>}
    </div>
  </details>;
}
