'use client';

import { Bot, Send } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, streamYoho, type KnowledgeCitation } from '@/lib/api';
import { KnowledgeReferences } from './knowledge-references';
import styles from './messages.module.css';

type Turn = { question: string; answer: string; mode: 'ai' | 'echo' | 'account'; citations?: KnowledgeCitation[] };

function YohoAvatar() {
  return <span className={styles.yohoAvatar}><Bot size={22} aria-hidden="true" /></span>;
}

function AssistantText({ text }: { text: string }) {
  return <p>{text.split(/(\/watch\/[a-zA-Z0-9-]{1,100})/g).map((part, i) =>
    /^\/watch\/[a-zA-Z0-9-]{1,100}$/.test(part)
      ? <Link key={i} className="text-link" href={part}>打开视频</Link> : part)}</p>;
}

export function YohoLink({ selected, close }: { selected?: boolean; close?: () => void }) {
  return <Link className={styles.row} href="/messages?tab=yoho" aria-current={selected ? 'page' : undefined}
    scroll={false} onClick={close}>
    <YohoAvatar />
    <span className={styles.personText}><strong>yoho助手</strong><small>AI 智能助手 · 测试中</small></span>
  </Link>;
}

export function YohoThread() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [partial, setPartial] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [usage, setUsage] = useState<string>();
  const request = useRef<AbortController | null>(null);
  const conversation = useRef('');
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns, pending, partial]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = draft.trim();
    if (!prompt || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(prompt);
    setDraft('');
    setError('');
    try {
      const history = turns.filter(t => t.mode === 'ai').slice(-3)
        .map(({ question, answer }) => ({ question, answer: answer.slice(0, 4000) }));
      conversation.current ||= Array.from(crypto.getRandomValues(new Uint8Array(16)),
        byte => byte.toString(16).padStart(2, '0')).join('');
      const reply = await streamYoho({ prompt, history, conversationId: conversation.current }, controller.signal, setPartial);
      setTurns(previous => [...previous, { question: prompt, answer: reply.text, mode: reply.mode, citations: reply.citations }]);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setDraft(prompt);
        setError(cause instanceof Error ? cause.message : '发送失败，请重试。');
      }
    } finally {
      request.current = null;
      setPartial('');
      setPending('');
    }
  }

  return <div className={styles.thread}>
    <header className={styles.threadHeading}>
      <div className={styles.row}><YohoAvatar /><strong>yoho助手</strong><small className={styles.connection}>测试中</small></div>
      <button className="text-link" type="button" onClick={async () => {
        try { const u = await api<{ calls: number; inputTokens: number; outputTokens: number; estimatedCost: number | null; currency?: string; unpricedCalls?: number }>('/ai/usage?days=7');
          setUsage(`近7天 ${u.calls} 次调用，输入 ${u.inputTokens} / 输出 ${u.outputTokens} token，估算成本 ${u.estimatedCost === null ? '未定价' : u.estimatedCost.toFixed(6) + ' ' + u.currency}${u.unpricedCalls ? `（${u.unpricedCalls}次未计价）` : ''}`);
        } catch { setUsage('暂时无法读取 AI 用量。'); }
      }}>我的用量</button>
      <button className="text-link" type="button" disabled={!!pending || !turns.length}
        onClick={() => { setTurns([]); setError(''); conversation.current = ''; }}>清空对话</button>
    </header>
    {usage && <p className={styles.connection} role="status">{usage}</p>}
    <div className={styles.history} ref={log} role="log" aria-label="助手对话">
      <div className={styles.bubble}><p>你好，我是 yoho助手。发送“我的主页”查看本人记录，或粘贴本站视频链接，问我指定时间的画面和字幕。</p>
        <small className={styles.connection}>离开会话后记录会清空。请勿发送敏感信息。</small></div>
      {turns.map((turn, i) => [
        <div key={'q' + i} className={styles.bubble} data-own="true"><p>{turn.question}</p></div>,
        <div key={'a' + i} className={styles.bubble}><AssistantText text={turn.answer} /><KnowledgeReferences citations={turn.citations} /></div>,
      ])}
      {pending && <><div className={styles.bubble} data-own="true"><p>{pending}</p></div>
        {partial ? <div className={styles.bubble}><p>{partial}</p></div>
          : <span className={styles.connection} role="status">yoho助手正在回复…</span>}</>}
    </div>
    <form className={styles.composer} onSubmit={submit}>
      <textarea aria-label="发送给 yoho助手" rows={2} maxLength={2000} value={draft} readOnly={!!pending}
        onChange={e => setDraft(e.target.value)} placeholder="给 yoho助手发消息"
        onKeyDown={e => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          e.preventDefault();
          if (!e.repeat) e.currentTarget.form?.requestSubmit();
        }} />
      <button className="button button-primary" type="submit" disabled={!!pending || !draft.trim()}>
        <Send size={16} aria-hidden="true" />发送</button>
      {error && <p role="alert" className="form-status">{error}</p>}
    </form>
  </div>;
}
