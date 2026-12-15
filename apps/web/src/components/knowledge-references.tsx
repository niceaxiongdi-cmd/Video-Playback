'use client';
import { useState } from 'react';
import { api, type KnowledgeCitation } from '@/lib/api';
export function KnowledgeReferences({ citations }: { citations?: KnowledgeCitation[] }) {
  const [originals, setOriginals] = useState<Record<string, string>>({});
  if (!citations?.length) return null;
  return <details style={{ marginTop: 10, fontSize: 12 }}><summary>{citations.some(c => c.cited) ? '引用来源' : '检索参考资料'}（{citations.length}）</summary>
    {citations.map(c => <details key={c.id} style={{ padding: '6px 0' }}><summary>[{c.number}] {c.section} / {c.title}{c.cited ? '' : '（检索参考）'}</summary>
      <p style={{ whiteSpace: 'pre-wrap' }}>{c.excerpt}</p>
      <small>回答所用片段 · {c.source}</small><br />
      <button className="text-link" type="button" onClick={async () => {
        try { const entry = await api<{ text: string }>('/ai/knowledge?title=' + encodeURIComponent(c.title)); setOriginals(old => ({ ...old, [c.id]: entry.text })); }
        catch { setOriginals(old => ({ ...old, [c.id]: '当前原文暂时无法读取，以上保留的是回答使用的片段。' })); }
      }}>查看当前原文</button>
      {originals[c.id] && <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit' }}>{originals[c.id]}</pre>}
    </details>)}
  </details>;
}
