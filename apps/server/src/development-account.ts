import type { createDatabaseClient } from '@platform/database';
import { developmentAccount } from '@platform/shared/development-account.js';
import { randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { authContact } from './auth-contact.js';

export const developmentAccountId = '3346743c-4031-4d8a-9aae-41bcf89caa5f';
export const developmentAccountPhone = authContact({ phone: developmentAccount.phone }).value;
const derivePassword = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;

export function developmentAccountEnabled() {
  return process.env.NODE_ENV !== 'production' && process.env.FRAME_DEV === '1';
}

export function developmentAccountBlocked(id: string) {
  return id === developmentAccountId && !developmentAccountEnabled();
}

export function isDevelopmentCredentials(phone: string, password: string) {
  return phone === developmentAccountPhone && isDevelopmentPassword(password);
}

export function isDevelopmentPassword(password: unknown): password is string {
  return developmentAccountEnabled() && password === developmentAccount.password;
}

export async function ensureDevelopmentAccount(db: ReturnType<typeof createDatabaseClient>) {
  const where = { phone: developmentAccountPhone };
  const select = { id: true } as const;
  const existing = await db.user.findUnique({ where, select });
  if (existing) return existing.id === developmentAccountId;

  const salt = randomBytes(16).toString('hex');
  const hash = await derivePassword(developmentAccount.password, salt, 64);
  const role = await db.role.upsert({
    where: { key: 'member' },
    update: { key: 'member' },
    create: { key: 'member', name: '会员' },
  });
  await db.user.createMany({
    data: { ...where, id: developmentAccountId, displayName: '测试用户', roleId: role.id, passwordHash: `${salt}:${hash.toString('hex')}` },
    skipDuplicates: true,
  });
  return (await db.user.findUnique({ where, select }))?.id === developmentAccountId;
}
