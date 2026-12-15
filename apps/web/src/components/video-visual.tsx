'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import styles from './video-visual.module.css';

type Frame = { id: string; timeMs: number; imageUrl: string; description: string; uncertain: boolean;
  ocr: { text: string; uncertain: boolean }[] };
type State = { status: 'ready' | 'idle' | 'processing' | 'failed'; completed?: number; total?: number; stage?: string; message?: string;
  analysis?: { frames: Frame[]; sceneDetection: string } };
type Reply = { answer: string; uncertain: boolean; references: { id: string; timeMs: number; imageUrl: string }[] };
const stamp = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
const stages: Record<string, string> = { queued: '准备解析', downloading: '读取原片', extracting: '提取关键帧', recognizing: '识别场景和文字', saving: '保存结果' };
const seek = (id: string, ms: number) => window.dispatchEvent(new CustomEvent('soraplay:video-seek', { detail: { id, ms } }));

export function VideoVisual({ id }: { id: string }) {
  const { user } = useAccount();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [question, setQuestion] = useState('');
  const [time, setTime] = useState('');
  const [reply, setReply] = useState<Reply>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!open || (state && state.status !== 'processing')) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<State>(`/videos/${id}/visual`, { signal: controller.signal }).then(next => {
        if (!controller.signal.aborted) { setState(next); setError(''); }
      }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '无法读取画面分析。'); });
    }, state ? 3000 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [id, open, state, attempt]);
  async function analyze() {
    if (!user || pending) return;
    setPending(true); setError('');
    try {
      const next = await api<State>(`/videos/${id}/visual`, { method: 'POST' });
      setState(next.status === 'ready' ? await api<State>(`/videos/${id}/visual`) : next);
    } catch (cause) { setError(cause instanceof Error ? cause.message : '画面解析失败。'); }
    finally { setPending(false); }
  }
  async function ask(event: FormEvent) {
    event.preventDefault();
    if (pending || !user || !question.trim()) return;
    let atMs: number | undefined;
    if (time.trim()) {
      const raw = time.trim(), match = raw.match(/^(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?$/);
      if (/^\d{1,5}(?:\.\d{1,3})?$/.test(raw)) atMs = Math.round(Number(raw) * 1000);
      else if (match) atMs = Number(match[1]) * 60000 + Number(match[2]) * 1000 + Number((match[3] ?? '').padEnd(3, '0'));
      else { setError('时间请填写秒数或 分:秒，例如 12.5 或 01:20。'); return; }
      if (atMs > 14400000) { setError('时间不能超过四小时。'); return; }
    }
    setPending(true); setError(''); setReply(undefined);
    try { setReply(await api<Reply>(`/videos/${id}/visual/ask`, { method: 'POST', body: { question, atMs } })); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '视觉问答失败。'); }
    finally { setPending(false); }
  }
  return <details className={styles.panel} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>画面分析 <span>关键帧 · 画面文字 · 视觉问答</span></summary>
    <div className={styles.body}>
      {!state && !error && <p role="status">正在读取画面分析…</p>}
      {(state?.status === 'idle' || state?.status === 'failed') && <>
        <p>{state.message || '提取代表画面，识别画面文字和场景。无需先生成语音字幕。'}</p>
        {user ? <button type="button" className="text-link" disabled={pending} onClick={analyze}>
          {pending ? '正在提交…' : state.status === 'failed' ? '重新解析画面' : '解析关键帧和文字'}</button> : <p>登录后可解析或提问。</p>}
      </>}
      {state?.status === 'processing' && <p role="status">{stages[state.stage ?? ''] || '正在解析画面'}
        {state.total ? `（${state.completed ?? 0}/${state.total}）` : ''}…</p>}
      {state?.analysis && <>
        <div className={styles.grid}>{state.analysis.frames.map(frame => <article className={styles.frame} key={frame.id}>
          <button type="button" className={styles.image} onClick={() => { seek(id, frame.timeMs); setTime(stamp(frame.timeMs)); }}
            aria-label={`跳到 ${stamp(frame.timeMs)}`}><img src={frame.imageUrl} alt={`视频 ${stamp(frame.timeMs)} 的采样画面`} loading="lazy" /></button>
          <button type="button" className="text-link" onClick={() => { seek(id, frame.timeMs); setTime(stamp(frame.timeMs)); }}>{stamp(frame.timeMs)}</button>
          <p>{frame.description}{frame.uncertain && '（画面信息有限）'}</p>
          <details><summary>画面文字{frame.ocr.length ? `（${frame.ocr.length}）` : ''}</summary>
            <div className={styles.ocr}>{frame.ocr.length ? frame.ocr.map((line, i) => <p key={i}>{line.text}{line.uncertain && '（待核对）'}</p>) : <p>未识别到清晰文字。</p>}</div>
          </details>
        </article>)}</div>
        <small>{state.analysis.sceneDetection === 'unavailable' ? '场景检测未完成，本次使用时间采样。' : '仅展示采样画面，未覆盖每一帧。'}画面文字与语音字幕分别识别。</small>
        <button type="button" className="text-link" disabled={pending} onClick={() => { setState(undefined); retry(n => n + 1); }}>刷新结果</button>
      </>}
      {user && <form className={styles.form} onSubmit={ask}>
        <label>时间（可选）<input aria-label="视觉问答时间" value={time} readOnly={pending} onChange={e => setTime(e.target.value)} placeholder="01:20 或 12.5" maxLength={12} /></label>
        <label>画面问题<textarea aria-label="画面问题" value={question} readOnly={pending} onChange={e => setQuestion(e.target.value)}
          maxLength={2000} rows={2} placeholder="例如：画面上的文字是什么？背景是什么颜色？" /></label>
        <button className="text-link" type="submit" disabled={pending || state?.status === 'processing' || !question.trim()}>
          {pending ? '正在处理…' : '询问画面'}</button>
        <small>指定时间会读取该位置的实际帧；留空时依据少量已解析关键帧回答。</small>
      </form>}
      {reply && <div className={styles.reply}><p>{reply.answer}</p>
        <div>依据画面 {reply.references.map(ref => <button className="text-link" type="button" key={ref.id}
          onClick={() => seek(id, ref.timeMs)}>{stamp(ref.timeMs)}</button>)}</div>
        {reply.uncertain && <small>画面信息有限，请结合原片核对。</small>}
      </div>}
      {error && <p role="alert">{error} <button type="button" className="text-link" onClick={() => { setState(undefined); retry(n => n + 1); }}>重新检查</button></p>}
    </div>
  </details>;
}
