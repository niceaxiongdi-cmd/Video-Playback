import { BadRequestException } from '@nestjs/common';

export function pagination(page: unknown, limit: unknown, defaultLimit = 12) {
  function positiveInteger(value: unknown, fallback: number, max: number) {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new BadRequestException('分页参数无效。');
    const result = Number(value);
    if (!Number.isSafeInteger(result) || result < 1 || result > max) throw new BadRequestException('分页参数超出范围。');
    return result;
  }
  const current = positiveInteger(page, 1, 1_000_000);
  const pageSize = positiveInteger(limit, defaultLimit, 50);
  return { page: current, pageSize, skip: (current - 1) * pageSize };
}
