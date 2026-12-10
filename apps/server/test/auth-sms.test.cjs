const assert = require('node:assert/strict');
const Module = require('node:module');
const { test } = require('node:test');
const { AuthCodeService } = require('../dist/auth-code.service.js');

const contact = { channel: 'phone', value: '+8613800138000' };

function setup(t, sdkResponse, overrides = {}) {
  const env = {
    AUTH_CODE_DELIVERY: 'provider',
    AUTH_CODE_SECRET: 'fixture-secret-for-sms-tests-only',
    AUTH_SMS_PROVIDER: 'aliyun',
    ALIBABA_CLOUD_ACCESS_KEY_ID: 'fixture-key-id',
    ALIBABA_CLOUD_ACCESS_KEY_SECRET: 'fixture-key-secret',
    AUTH_ALIYUN_SMS_SIGN_NAME: 'fixture-sign',
    AUTH_ALIYUN_SMS_TEMPLATE_CODE: 'SMS_123456789',
    ...overrides,
  };
  const previous = Object.entries(env).map(([key]) => [key, process.env[key]]);
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const challenges = new Map();
  const redis = {
    set: async () => 'OK',
    multi() {
      const writes = [];
      return {
        incr() { return this; },
        hset(key, data) { writes.push([key, data.digest]); return this; },
        expire() { return this; },
        async exec() { for (const [key, digest] of writes) challenges.set(key, digest); return [[null, 1]]; },
      };
    },
    async eval(_script, _count, key, digest) {
      if (challenges.get(key) !== digest) return 0;
      challenges.delete(key);
      return 1;
    },
  };

  const calls = [];
  class Config { constructor(value) { Object.assign(this, value); } }
  class SendSmsRequest { constructor(value) { Object.assign(this, value); } }
  class Client {
    constructor(config) { this.config = config; }
    async sendSms(request) { calls.push({ config: this.config, request }); return sdkResponse(); }
  }
  const originalLoad = Module._load;
  t.mock.method(Module, '_load', function (name, ...args) {
    if (name === '@alicloud/dysmsapi20170525') return { default: Client, SendSmsRequest };
    if (name === '@alicloud/openapi-client') return { Config };
    return originalLoad.call(this, name, ...args);
  });

  const service = new AuthCodeService({ redis });
  const warn = t.mock.method(service.logger, 'warn', () => {});
  return { service, calls, challenges, warn };
}

for (const purpose of ['register', 'login']) {
  test(`sends an Aliyun SMS and enables a single-use ${purpose} code`, async (t) => {
    const { service, calls, challenges } = setup(t, () => {
      assert.equal(challenges.size, 0);
      return { body: { code: 'OK' } };
    });
    assert.deepEqual(await service.send(contact, purpose, 'test-localhost', true), { delivery: 'provider', retryAfterSeconds: 60 });
    assert.equal(calls.length, 1);
    const [{ config, request }] = calls;
    assert.equal(config.endpoint, 'dysmsapi.aliyuncs.com');
    assert.equal(config.accessKeyId, 'fixture-key-id');
    assert.equal(request.phoneNumbers, '13800138000');
    assert.equal(request.signName, 'fixture-sign');
    assert.equal(request.templateCode, 'SMS_123456789');
    const { code } = JSON.parse(request.templateParam);
    assert.match(code, /^\d{6}$/);
    await assert.rejects(service.confirm(contact, purpose === 'login' ? 'register' : 'login', code), { status: 401 });
    await service.confirm(contact, purpose, code);
    await assert.rejects(service.confirm(contact, purpose, code), { status: 401 });
  });
}

test('reports missing Aliyun settings without sending a request', async (t) => {
  const { service, calls } = setup(t, () => ({ body: { code: 'OK' } }), { AUTH_ALIYUN_SMS_TEMPLATE_CODE: '' });
  await assert.rejects(service.send(contact, 'register', 'test-localhost', true), { status: 503, message: '阿里云短信服务尚未配置。' });
  assert.equal(calls.length, 0);
});

test('uses an Aliyun SMS code for password recovery once and only for the bound phone', async (t) => {
  const { service, calls } = setup(t, () => ({ body: { code: 'OK' } }));
  const scope = 'fixture-user:old-password';
  await service.send(contact, 'password-reset', 'test-localhost', true, scope);
  await new Promise(setImmediate);
  assert.equal(calls.length, 1);
  const { code } = JSON.parse(calls[0].request.templateParam);
  const otherPhone = { ...contact, value: '+8613800138001' };
  await assert.rejects(service.confirm(otherPhone, 'password-reset', code, scope), { status: 400 });
  await assert.rejects(service.confirm(contact, 'login', code, scope), { status: 401 });
  await service.confirm(contact, 'password-reset', code, scope);
  await assert.rejects(service.confirm(contact, 'password-reset', code, scope), { status: 400 });
});

test('does not send domestic SMS to an international number', async (t) => {
  const { service, calls } = setup(t, () => ({ body: { code: 'OK' } }));
  const international = { channel: 'phone', value: '+12025550113' };
  await assert.rejects(service.send(international, 'register', 'test-localhost', true), { status: 400 });
  await assert.rejects(service.send(international, 'login', 'test-localhost', false), { status: 400 });
  assert.equal(calls.length, 0);
});

test('rejects an Aliyun business error even when the SDK returns a response', async (t) => {
  const { service, calls, challenges } = setup(t, () => ({ statusCode: 200, body: { code: 'isv.SMS_TEMPLATE_ILLEGAL' } }));
  await assert.rejects(service.send(contact, 'login', 'test-localhost', true), { status: 503 });
  assert.equal(calls.length, 1);
  assert.equal(challenges.size, 0);
});

test('does not leak provider exceptions or enable a code on network failure', async (t) => {
  const { service, challenges, warn } = setup(t, () => { throw new Error(`Sensitive request ${contact.value}`); });
  await assert.rejects(service.send(contact, 'register', 'test-localhost', true), { status: 503, message: '短信验证码发送失败，请稍后重试。' });
  assert.deepEqual(warn.mock.calls[0].arguments, ['Verification delivery unavailable (Aliyun SMS)']);
  assert.equal(challenges.size, 0);
});
