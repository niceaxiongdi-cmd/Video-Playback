import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Citation } from './citations.js';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createKnowledgeChain, knowledgeResult, type KnowledgeQuery } from './knowledge-chain.js';

@Injectable()
export class RagService {
  private readonly chain = createKnowledgeChain(input => this.fetchPassages(input));
  private readonly cache = new Map<string, { expires: number; value: { context: string; citations: Citation[] } }>();
  private readonly pending = new Map<string, Promise<{ context: string; citations: Citation[] }>>();
  async context(question: string, history: { question: string; answer: string }[] = []): Promise<string | undefined> {
    if (process.env.RAG_ENABLED !== '1') return;
    return (await this.retrieve(question, history)).context;
  }
  async retrieve(question: string, history: { question: string; answer: string }[] = []): Promise<{ context: string; citations: Citation[] }> {
    if (process.env.RAG_ENABLED !== '1') return { context: '', citations: [] };
    const file = await stat(resolve(__dirname, '../../yoho-knowledge.md')).catch(() => undefined);
    const key = createHash('sha256').update(JSON.stringify([question, history.map(t => t.question), process.env.RAG_SERVICE_URL,
      process.env.RAG_API_TOKEN, file?.mtimeMs, file?.size])).digest('hex');
    const ttl = Math.max(0, Math.min(60000, Number(process.env.RAG_CLIENT_CACHE_MS ?? 15000) || 0));
    const cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) return structuredClone(cached.value);
    let work = this.pending.get(key);
    if (!work) {
      work = this.fetchContext(question, history).then(value => {
        if (ttl) this.cache.set(key, { expires: Date.now() + ttl, value });
        while (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value!);
        return value;
      }).finally(() => this.pending.delete(key));
      this.pending.set(key, work);
    }
    return structuredClone(await work);
  }
  private async fetchContext(question: string, history: { question: string; answer: string }[]) {
    try {
      // Only questions enter the public retrieval chain, never previous answers
      // or actor identifiers. Private business routes bypass this service.
      return await this.chain.invoke({ question, previous: history.slice(-3).map(t => t.question) }, { callbacks: [] });
    } catch {
      throw new ServiceUnavailableException('知识库检索暂时不可用，请稍后重试。');
    }
  }
  private async fetchPassages({ question, previous }: KnowledgeQuery) {
    const url = new URL(process.env.RAG_SERVICE_URL || 'http://127.0.0.1:8105');
    const token = process.env.RAG_API_TOKEN ?? '';
    const ms = Number(process.env.RAG_TIMEOUT_MS || 45000);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      token.length < 24 || !Number.isInteger(ms) || ms < 1 || ms > 120000) throw new Error();
    const response = await fetch(new URL('/query', url), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(ms),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ question, previous, top_k: 5 }),
    });
    if (!response.ok) { await response.body?.cancel(); throw new Error(); }
    const raw = await response.text();
    if (raw.length > 50000) throw new Error();
    return knowledgeResult.parse(JSON.parse(raw)).hits;
  }
}

