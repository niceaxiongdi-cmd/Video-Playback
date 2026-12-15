import { HttpException, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
type Tokens = { inputTokens?: number; outputTokens?: number };
export type UsageRecord = {
  actorId?: string; provider: string; model: string; operation: string; tokens?: Tokens;
  status: 'success' | 'failed' | 'cancelled'; durationMs: number
};
const buckets = [1000, 3000, 10000, 30000, 60000, 120000, 300000, Number.MAX_SAFE_INTEGER];
const day = (time = Date.now()) => new Date(time).toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
const actor = (id: string) => createHash('sha256').update(id).digest('hex');
const acquire = "redis.call('zremrangebyscore',KEYS[1],'-inf',ARGV[1]); if redis.call('zcard',KEYS[1]) >= tonumber(ARGV[3]) then return 0 end; redis.call('zadd',KEYS[1],ARGV[2],ARGV[4]); redis.call('expire',KEYS[1],360); return 1";
const accountAcquire = "if redis.call('exists',KEYS[1])==1 then return 0 end; local n=tonumber(redis.call('get',KEYS[2]) or '0'); if n>=10 then return -1 end; redis.call('set',KEYS[1],ARGV[1],'EX',300); redis.call('incr',KEYS[2]); redis.call('expire',KEYS[2],90); return 1";
@Injectable()
export class AiUsageService implements OnModuleDestroy {
  private readonly logger = new Logger(AiUsageService.name);
  private readonly redis = process.env.REDIS_URL ? new Redis(process.env.REDIS_URL, {
    lazyConnect: true,
    connectTimeout: 2000, commandTimeout: 2000, maxRetriesPerRequest: 0, retryStrategy: null
  }) : undefined;
  constructor() { this.redis?.on('error', () => { }); }
  async accountPermit(actorId: string) {
    if (!this.redis) return;
    const key = 'yoho:ai:account:{' + actor(actorId) + '}:lock', token = randomUUID();
    let accepted: unknown;
    try { accepted = await this.redis.eval(accountAcquire, 2, key, key + ':minute:' + Math.floor(Date.now() / 60000), token); }
    catch { throw new HttpException('AI 调度服务暂时不可用。', 503); }
    if (accepted !== 1) throw new HttpException('请求过于频繁，请稍后重试。', 429);
    const controller = new AbortController();
    const heartbeat = setInterval(() => {
      void this.redis!.eval("if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('expire',KEYS[1],300) end return 0", 1, key, token)
        .then(n => { if (n !== 1) controller.abort(); }).catch(() => controller.abort());
    }, 30000);
    heartbeat.unref();
    return {
      signal: controller.signal, release: async () => {
        clearInterval(heartbeat);
        await this.redis!.eval("if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end return 0", 1, key, token).catch(() => { });
      }
    };
  }
  async permit(lane: 'text' | 'vision', signal?: AbortSignal) {
    if (!this.redis) return { signal: new AbortController().signal, release: async () => { } };
    const limit = Number(lane === 'vision' ? process.env.AI_VISION_CONCURRENCY || 1 : process.env.AI_MODEL_CONCURRENCY || 2);
    if (!Number.isInteger(limit) || limit < 1 || limit > 32) throw new HttpException('AI 并发配置无效。', 503);
    const key = 'yoho:ai:slots:' + lane, token = randomUUID();
    let accepted = false;
    for (let i = 0; i < 21; i++) {
      signal?.throwIfAborted();
      try { accepted = await this.redis.eval(acquire, 1, key, Date.now(), Date.now() + 300000, limit, token) === 1; }
      catch { throw new HttpException('AI 调度服务暂时不可用。', 503); }
      if (accepted) break;
      if (i < 20) await delay(100, undefined, { signal });
    }
    if (!accepted) throw new HttpException('AI 正忙，请稍后重试。', 429);
    const controller = new AbortController();
    const heartbeat = setInterval(() => { void this.redis!.zadd(key, 'XX', 'CH', Date.now() + 300000, token).then(n => { if (!n) controller.abort(); }).catch(() => controller.abort()); }, 30000);
    heartbeat.unref();
    return { signal: controller.signal, release: async () => { clearInterval(heartbeat); await this.redis!.zrem(key, token).catch(() => { }); } };
  }
  async record(record: UsageRecord) {
    if (!this.redis) return;
    try {
      const price = JSON.parse(process.env.AI_PRICING_JSON || '{}')[record.provider + '/' + record.model];
      const tokenCount = (n?: number) => Number.isFinite(n) && n! >= 0 ? Math.floor(n!) : 0;
      const input = tokenCount(record.tokens?.inputTokens), output = tokenCount(record.tokens?.outputTokens);
      const priced = Number.isFinite(record.tokens?.inputTokens) && Number.isFinite(record.tokens?.outputTokens) && Number.isFinite(price?.inputPerMillion) && price.inputPerMillion >= 0 && Number.isFinite(price?.outputPerMillion) && price.outputPerMillion >= 0;
      const micros = priced ? Math.round(input * price.inputPerMillion + output * price.outputPerMillion) : 0;
      if (!Number.isSafeInteger(micros)) throw Error('Invalid cost');
      const model = Buffer.from(record.provider + '/' + record.model).toString('base64url');
      const values: Record<string, number> = {
        calls: 1, [record.status]: 1, inputTokens: input, outputTokens: output,
        latencyMs: Math.max(0, Math.round(record.durationMs)), costMicros: micros, [priced ? 'pricedCalls' : 'unpricedCalls']: 1,
        ['bucket:' + buckets.find(n => n >= record.durationMs)]: 1, ['model:' + model + ':calls']: 1,
        ['model:' + model + ':inputTokens']: input, ['model:' + model + ':outputTokens']: output, ['model:' + model + ':costMicros']: micros,
        ['model:' + model + (priced ? ':pricedCalls' : ':unpricedCalls')]: 1,
        ['operation:' + record.operation.replace(/[^a-z-]/gi, '').slice(0, 40)]: 1
      };
      const keys = ['yoho:ai:usage:global:' + day()];
      if (record.actorId) keys.push('yoho:ai:usage:' + actor(record.actorId) + ':' + day());
      const pipe = this.redis.pipeline();
      for (const key of keys) { for (const [field, value] of Object.entries(values)) pipe.hincrby(key, field, value); pipe.expire(key, 93 * 86400); }
      if ((await pipe.exec())?.some(([error]) => error)) throw Error();
    } catch { this.logger.warn('AI usage aggregation could not be saved'); }
  }
  async read(actorId?: string, days = 7) {
    if (!Number.isInteger(days) || days < 1 || days > 31) throw new HttpException('统计天数应为 1 到 31。', 400);
    if (!this.redis) return { enabled: false, days, calls: 0, inputTokens: 0, outputTokens: 0, estimatedCost: null, models: [] };
    const totals: Record<string, number> = {};
    try {
      const rows = await Promise.all(Array.from({ length: days }, (_, i) => this.redis!.hgetall('yoho:ai:usage:' + (actorId ? actor(actorId) : 'global') + ':' + day(Date.now() - i * 86400000))));
      for (const row of rows) for (const [field, value] of Object.entries(row)) totals[field] = (totals[field] || 0) + Number(value);
    } catch { throw new HttpException('暂时无法读取 AI 用量。', 503); }
    const calls = totals.calls || 0;
    let accumulated = 0;
    const p95 = buckets.find(b => { accumulated += totals['bucket:' + b] || 0; return accumulated >= Math.ceil(calls * .95); });
    const models = Object.keys(totals).filter(k => /^model:.+:calls$/.test(k)).map(k => {
      const prefix = k.slice(0, -5);
      return {
        model: Buffer.from(k.split(':')[1], 'base64url').toString(), calls: totals[k], inputTokens: totals[prefix + 'inputTokens'] || 0,
        outputTokens: totals[prefix + 'outputTokens'] || 0, estimatedCost: totals[prefix + 'pricedCalls'] ? (totals[prefix + 'costMicros'] || 0) / 1000000 : null,
        unpricedCalls: totals[prefix + 'unpricedCalls'] || 0
      };
    });
    return {
      enabled: true, days, calls, success: totals.success || 0, failed: totals.failed || 0, cancelled: totals.cancelled || 0,
      inputTokens: totals.inputTokens || 0, outputTokens: totals.outputTokens || 0, estimatedCost: totals.pricedCalls ? (totals.costMicros || 0) / 1000000 : null,
      unpricedCalls: totals.unpricedCalls || 0, currency: process.env.AI_PRICE_CURRENCY || 'USD', averageMs: calls ? Math.round((totals.latencyMs || 0) / calls) : 0,
      p95BucketMs: p95 && p95 < Number.MAX_SAFE_INTEGER && calls ? p95 : null, models
    };
  }
  onModuleDestroy() { this.redis?.disconnect(); }
}
