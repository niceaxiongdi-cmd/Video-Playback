const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createDatabaseClient } = require('@platform/database');
const { UsersService } = require('../dist/users.service.js');

test('mention picker pages through mutual friends and searches only active followed users', {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const rollback = new Error('rollback');
  try {
    await db.$transaction(async tx => {
      const { id: roleId } = await tx.role.findFirstOrThrow({ select: { id: true } });
      const users = Array.from({ length: 36 }, (_, i) => ({
        id: randomUUID(), email: randomUUID() + '@example.invalid', uid: 8100000000n + BigInt(i), roleId,
        displayName: i === 32 ? 'Fiona_%' : '好友' + i, passwordHash: 'test-only',
        status: i === 34 ? 'BANNED' : 'ACTIVE',
      }));
      await tx.user.createMany({ data: users });
      const viewer = users[0].id;
      const edges = [];
      for (let i = 1; i < users.length; i++) {
        if (i !== 33 && i !== 35) edges.push({ followerId: viewer, targetId: users[i].id });
        if (i !== 32 && i !== 35) edges.push({ followerId: users[i].id, targetId: viewer });
      }
      await tx.follow.createMany({ data: edges });
      const service = new UsersService({ database: tx });
      const first = await service.mentions(viewer, {});
      const last = await service.mentions(viewer, { page: '2' });
      assert.equal(first.items.length, 30);
      assert.equal(first.hasMore, true);
      assert.equal(last.hasMore, false);
      assert.deepEqual(new Set([...first.items, ...last.items].map(u => u.uid)),
        new Set(users.slice(1, 32).map(u => String(u.uid))));
      for (const q of ['fIoNa', 'UID 8100000032', '_%', '%']) {
        const result = await service.mentions(viewer, { q });
        assert.deepEqual(result.items.map(u => u.displayName), ['Fiona_%']);
      }
      for (const q of ['好友33', '好友34', '好友35', '好友0']) {
        assert.equal((await service.mentions(viewer, { q })).items.length, 0);
      }
      throw rollback;
    }).catch(error => { if (error !== rollback) throw error; });
  } finally {
    await db.$disconnect();
  }
});
