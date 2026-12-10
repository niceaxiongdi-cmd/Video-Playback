import type { AccountStatus } from '@platform/shared';

export const accountStatusText: Record<AccountStatus, string> = { ACTIVE: '', BANNED: '该用户已被封禁', CLOSED: '该用户暂已注销' };
