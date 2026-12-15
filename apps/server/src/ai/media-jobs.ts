import { ConflictException, Injectable, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InfrastructureService } from '../infrastructure/infrastructure.service.js';
import { MediaError } from './timeline.js';

export type MediaProgress = { status: 'processing' | 'failed'; stage?: string; completed?: number; total?: number; message?: string };
export type MediaTask = { signal: AbortSignal; progress: (stage: string, completed?: number, total?: number) => Promise<void>; check: () => Promise<void> };
const release = "if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('del',KEYS[1]) end return 0";
const renew = "if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('expire',KEYS[1],90) end return 0";

@Injectable()
export class MediaJobs implements OnModuleDestroy {
  private readonly active = new Map<AbortController, Promise<void>>();
  constructor(private readonly infra: InfrastructureService) {}

  async status(key: string, scope: string): Promise<MediaProgress | undefined> {
    const redis = this.infra.redis;
    const [lease, saved] = await redis.mget(key, key + ':state:' + scope);
    const state = saved ? JSON.parse(saved) as MediaProgress : undefined;
    if (lease?.startsWith(scope + ':')) return { ...state, status: 'processing' };
    if (state?.status === 'failed') return state;
    if (state?.status === 'processing') return { status: 'failed', message: '任务已中断，请重新生成。' };
  }

  async start(key: string, scope: string, work: (task: MediaTask) => Promise<void>, failure: string, timeoutMs = 3600000,
    finished?: (error?: unknown) => void) {
    const redis = this.infra.redis;
    const token = scope + ':' + randomUUID();
    if (!await redis.set(key, token, 'EX', 90, 'NX')) {
      if ((await redis.get(key))?.startsWith(scope + ':')) return { status: 'processing' as const };
      throw new ConflictException('正在处理其他视频，请稍后再试。');
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]);
    const stateKey = key + ':state:' + scope;
    const check = async () => {
      signal.throwIfAborted();
      if (await redis.get(key) !== token) throw new Error('Lost media lease');
    };
    const progress = async (stage: string, completed?: number, total?: number) => {
      await check();
      await redis.set(stateKey, JSON.stringify({ status: 'processing', stage, completed, total }), 'EX', 86400);
    };
    let renewing = false;
    const heartbeat = setInterval(async () => {
      if (renewing) return;
      renewing = true;
      try { if (await redis.eval(renew, 1, key, token) !== 1) controller.abort(); }
      catch { controller.abort(); }
      finally { renewing = false; }
    }, 20000);
    heartbeat.unref();
    let failed: unknown;
    const done = (async () => {
      try {
        await progress('queued');
        await work({ signal, progress, check });
        await check();
        await redis.del(stateKey);
      } catch (error) {
        failed = error;
        if (await redis.get(key).catch(() => null) === token) {
          const message = error instanceof MediaError ? error.message : failure;
          await redis.set(stateKey, JSON.stringify({ status: 'failed', message }), 'EX', 86400).catch(() => {});
        }
      } finally {
        clearInterval(heartbeat);
        await redis.eval(release, 1, key, token).catch(() => {});
        this.active.delete(controller);
        finished?.(failed);
      }
    })();
    this.active.set(controller, done);
    return { status: 'processing' as const };
  }

  async settled() { await Promise.all(this.active.values()); }
  async onModuleDestroy() {
    for (const controller of this.active.keys()) controller.abort();
    await this.settled();
  }
}
