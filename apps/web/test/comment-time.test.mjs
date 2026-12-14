import test from 'node:test';
import assert from 'node:assert/strict';
import { commentTime } from '../src/lib/comment-time.ts';

test('comment time transitions at minute, hour, day and just after 72 hours', () => {
  const date = new Date(2026, 11, 4, 9, 5);
  for (const [ms, expected] of [[0, '刚刚'], [59999, '刚刚'], [60000, '1分钟前'],
    [3599999, '59分钟前'], [3600000, '1小时前'], [86399999, '23小时前'],
    [86400000, '1天前'], [172800000, '2天前'], [259200000, '3天前'],
    [259200001, '2026-12-04 09:05']]) {
    const { label, next } = commentTime(date, date.getTime() + ms);
    assert.equal(label, expected);
    if (next !== null) assert.notEqual(commentTime(date, date.getTime() + ms + next).label, label);
  }
});
