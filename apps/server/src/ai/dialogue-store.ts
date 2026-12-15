import { HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { InfrastructureService } from '../infrastructure/infrastructure.service.js';
import { dialogueMemory, type DialogueMemory } from './dialogue-intent.js';

// The lock and state share a Redis hash slot. Never accept an actor from a body.
const commit = `if redis.call('get', KEYS[2]) == ARGV[1] then
 redis.call('set', KEYS[1], ARGV[2], 'EX', 1800)
 redis.call('del', KEYS[2]) return 1 end return 0`;
const release = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0`;

@Injectable()
export class DialogueStore {
  constructor(private readonly infra: InfrastructureService) {}

  async transact<T>(actor: string, conversation: string | undefined,
    work: (memory: DialogueMemory, save: (next: DialogueMemory) => Promise<void>) => Promise<{ result: T; next: DialogueMemory; completed: boolean }>) {
    // Legacy clients keep their stateless contract.
    if (!conversation) return (await work({ focus: 'none' }, async () => {})).result;
    const scope = createHash('sha256').update(actor + '\0' + conversation).digest('hex');
    const key = 'yoho:dialogue:{' + scope + '}';
    const lock = key + ':lock';
    const token = randomUUID();
    const redis = this.infra.redis;
    let acquired: unknown;
    try { acquired = await redis.set(lock, token, 'EX', 300, 'NX'); }
    catch { throw new ServiceUnavailableException('会话服务暂时不可用，请稍后重试。'); }
    if (!acquired) throw new HttpException('当前对话正在回复，请稍后再试。', 429);
    try {
      let memory: DialogueMemory = { focus: 'none' };
      try {
        const saved = await redis.get(key);
        if (saved) memory = dialogueMemory.parse(JSON.parse(saved));
      } catch { throw new ServiceUnavailableException('无法读取会话，请清空对话后重试。'); }
      let committed = false;
      const save = async (next: DialogueMemory) => {
        if (committed) return;
        const saved = await redis.eval(commit, 2, key, lock, token, JSON.stringify(dialogueMemory.parse(next)));
        if (saved !== 1) throw new ServiceUnavailableException('会话已过期，请重新提问。');
        committed = true;
      };
      const { result, next, completed } = await work(memory, save);
      if (completed) await save(next);
      return result;
    } finally {
      await redis.eval(release, 1, lock, token).catch(() => undefined);
    }
  }
}
