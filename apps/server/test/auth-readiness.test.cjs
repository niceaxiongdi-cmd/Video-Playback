const assert = require('node:assert/strict');
const { test } = require('node:test');
const { AuthService } = require('../dist/auth.service.js');
const { HealthController } = require('../dist/health/health.controller.js');

test('auth readiness waits for the account schema and Redis after the API is live', async (t) => {
  const key = process.env.SESSION_JWT_SECRET;
  process.env.SESSION_JWT_SECRET = 'auth-readiness-test-key-for-unit-tests';
  t.after(() => {
    if (key === undefined) delete process.env.SESSION_JWT_SECRET;
    else process.env.SESSION_JWT_SECRET = key;
  });

  let migrated = false;
  let redisReady = true;
  const infrastructure = {
    database: {
      user: { async findFirst() { if (!migrated) throw Object.assign(new Error('Missing account column'), { code: 'P2022' }); } },
      session: { async findFirst() {} },
    },
    redis: { async ping() { if (!redisReady) throw new Error('Redis is starting'); } },
  };
  const health = new HealthController(infrastructure, new AuthService(infrastructure));
  assert.deepEqual(health.live(), { status: 'ok' });
  await assert.rejects(health.authReady(), (error) => error.getStatus() === 503 && /数据库迁移/.test(error.message));
  migrated = true;
  redisReady = false;
  await assert.rejects(health.authReady(), (error) => error.getStatus() === 503 && /Redis/.test(error.message));
  redisReady = true;
  assert.deepEqual(await health.authReady(), { status: 'ok' });
});
