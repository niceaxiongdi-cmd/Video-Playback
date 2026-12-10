const assert = require('node:assert/strict');
const { Duplex } = require('node:stream');
const { test } = require('node:test');
const tls = require('node:tls');
const { Logger } = require('@nestjs/common');
const { AuthCodeService } = require('../dist/auth-code.service.js');
const { AuthService } = require('../dist/auth.service.js');

const sender = 'config-fixture@qq.com';
const recipient = { channel: 'email', value: 'recipient@example.test' };
const authorizationCode = 'fixture-code-only';

function setup(t, overrides = {}) {
  const values = {
    AUTH_EMAIL_PROVIDER: 'qq',
    AUTH_CODE_DELIVERY: 'provider',
    AUTH_EMAIL_CODE_DELIVERY: '',
    AUTH_CODE_SECRET: 'fixture-secret-for-registration-tests-only',
    AUTH_QQ_SMTP_USER: sender,
    AUTH_QQ_SMTP_AUTH_CODE: authorizationCode,
    ...overrides,
  };
  const before = Object.keys(values).map((key) => [key, process.env[key]]);
  t.after(() => {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, values);

  const challenges = new Map();
  const issued = Promise.withResolvers();
  const redis = {
    set: async () => 'OK',
    multi() {
      const operations = [];
      return {
        incr() { operations.push(() => 1); return this; },
        hset(key, data) { operations.push(() => { challenges.set(key, data); issued.resolve(); }); return this; },
        expire() { operations.push(() => 1); return this; },
        async exec() { return operations.map((operation) => [null, operation()]); },
      };
    },
    async eval(_script, _numKeys, key, digest) {
      if (challenges.get(key)?.digest !== digest) return 0;
      challenges.delete(key);
      return 1;
    },
  };
  return { service: new AuthCodeService({ redis }), challenges, issued: issued.promise };
}

function mockSmtp(t, replies) {
  const commands = [];
  let greeted = false;
  const socket = new Duplex({
    read() {
      if (greeted) return;
      greeted = true;
      this.push('220 fake QQ');
      setImmediate(() => this.push(' SMTP ready\r\n'));
    },
    write(chunk, _encoding, done) {
      const reply = replies[commands.length];
      commands.push(chunk.toString().slice(0, -2));
      if (!reply) return done(new Error('Unexpected SMTP command'));
      for (const part of reply.split('|')) this.push(part);
      done();
    },
  });
  const connect = t.mock.method(tls, 'connect', () => socket);
  return { connect, commands };
}

test('enqueues a QQ SMTP registration email before enabling its one-time code', async (t) => {
  const { service, challenges } = setup(t);
  const smtp = mockSmtp(t, [
    '250-fake.qq.com\r\n250-AUTH LOGIN PLAIN\r\n250| SIZE 102400\r\n', '334 username\r\n',
    '334 password\r\n', '235 authorized\r\n', '250 sender accepted\r\n', '250 recipient accepted\r\n',
    '354 end with dot\r\n', '250 queued\r\n', '221 goodbye\r\n',
  ]);

  const response = await service.send(recipient, 'register', 'test-localhost', true);
  assert.deepEqual(response, { retryAfterSeconds: 60, delivery: 'provider' });
  assert.deepEqual(smtp.connect.mock.calls[0].arguments[0], {
    host: 'smtp.qq.com', port: 465, servername: 'smtp.qq.com', minVersion: 'TLSv1.2', rejectUnauthorized: true,
  });
  const base64 = (value) => Buffer.from(value).toString('base64');
  assert.deepEqual(smtp.commands.slice(0, 7), [
    'EHLO soraplay.local', 'AUTH LOGIN', base64(sender), base64(authorizationCode),
    `MAIL FROM:<${sender}>`, `RCPT TO:<${recipient.value}>`, 'DATA',
  ]);
  assert.equal(smtp.commands[8], 'QUIT');
  const [headers, body] = smtp.commands[7].split('\r\n\r\n');
  assert.ok(headers.includes(`From: SoraPlay <${sender}>`));
  assert.ok(headers.includes(`To: <${recipient.value}>`));
  assert.ok(headers.includes(`Subject: =?UTF-8?B?${base64('SoraPlay 注册验证码')}?=`));
  assert.ok(body.endsWith('\r\n.'));
  const content = Buffer.from(body.slice(0, -3), 'base64').toString('utf8');
  const code = content.match(/验证码：(\d{6})。/)?.[1];
  assert.ok(code);
  assert.match(content, /5 分钟内有效/);
  assert.match([...challenges.values()][0].digest, /^[a-f0-9]{64}$/);
  await service.confirm(recipient, 'register', code);
  assert.equal(challenges.size, 0);
  await assert.rejects(service.confirm(recipient, 'register', code), { message: '验证码错误或已失效，请检查或重新获取。' });
});

test('requires a QQ SMTP authorization code without opening a connection', async (t) => {
  const { service, challenges } = setup(t, { AUTH_QQ_SMTP_AUTH_CODE: '' });
  const connect = t.mock.method(tls, 'connect', () => { throw new Error('Unexpected network connection'); });
  await assert.rejects(service.send(recipient, 'register', 'test-localhost', true), { message: 'QQ 邮箱发送服务尚未配置。' });
  assert.equal(connect.mock.callCount(), 0);
  assert.equal(challenges.size, 0);
});

test('sends a scoped password reset code only for a deliverable email', { timeout: 5000 }, async (t) => {
  const { service, challenges, issued } = setup(t);
  const smtp = mockSmtp(t, [
    '250 ready\r\n', '334 username\r\n', '334 password\r\n', '235 authorized\r\n',
    '250 sender accepted\r\n', '250 recipient accepted\r\n', '354 go ahead\r\n', '250 queued\r\n', '221 goodbye\r\n',
  ]);
  const unknown = await service.send(recipient, 'password-reset', 'test-localhost', false);
  assert.equal(smtp.connect.mock.callCount(), 0);
  const scope = 'fixture-user:password-at-time-of-request';
  assert.deepEqual(await service.send(recipient, 'password-reset', 'test-localhost', true, scope), unknown);
  await issued;
  const [headers, body] = smtp.commands[7].split('\r\n\r\n');
  const subject = Buffer.from('SoraPlay 重置密码验证码').toString('base64');
  assert.ok(headers.includes(`Subject: =?UTF-8?B?${subject}?=`));
  const code = Buffer.from(body.slice(0, -3), 'base64').toString('utf8').match(/验证码：(\d{6})。/)?.[1];
  assert.ok(code);
  await assert.rejects(service.confirm(recipient, 'password-reset', code, 'fixture-user:different-password'));
  await service.confirm(recipient, 'password-reset', code, scope);
  assert.equal(challenges.size, 0);
  await assert.rejects(service.confirm(recipient, 'password-reset', code, scope));
});

test('does not expose password reset codes through development console delivery', async (t) => {
  const { service } = setup(t, { API_HOST: '127.0.0.1', NODE_ENV: 'test', AUTH_EMAIL_CODE_DELIVERY: 'console' });
  const log = t.mock.method(console, 'info', () => {});
  await assert.rejects(service.send(recipient, 'password-reset', 'test-localhost', true), { message: '找回密码需要启用邮件发送服务。' });
  assert.equal(log.mock.callCount(), 0);
});

test('allows real email delivery while local SMS still uses the console', async (t) => {
  const { service } = setup(t, {
    API_HOST: '127.0.0.1', NODE_ENV: 'test', AUTH_CODE_DELIVERY: 'console', AUTH_EMAIL_CODE_DELIVERY: 'provider',
  });
  const smtp = mockSmtp(t, [
    '250 ready\r\n', '334 username\r\n', '334 password\r\n', '235 authorized\r\n',
    '250 sender accepted\r\n', '250 recipient accepted\r\n', '354 go ahead\r\n', '250 queued\r\n', '221 goodbye\r\n',
  ]);
  const log = t.mock.method(console, 'info', () => {});
  assert.equal((await service.send(recipient, 'register', 'test-localhost', true)).delivery, 'provider');
  assert.equal(log.mock.callCount(), 0);
  const phone = { channel: 'phone', value: '+12025550113' };
  assert.equal((await service.send(phone, 'register', 'test-localhost', true)).delivery, 'console');
  assert.match(log.mock.calls[0].arguments[0], /\[auth:dev-code\] register phone 0113: \d{6}/);
  assert.equal(smtp.connect.mock.callCount(), 1);
});

test('does not enable a registration code when QQ rejects the credentials', async (t) => {
  const { service, challenges } = setup(t);
  const warning = t.mock.method(Logger.prototype, 'warn', () => {});
  const smtp = mockSmtp(t, ['250 ready\r\n', '334 username\r\n', '334 password\r\n', '535 credentials rejected\r\n']);
  await assert.rejects(service.send(recipient, 'register', 'test-localhost', true), { message: '验证码发送失败，请稍后重试。' });
  assert.equal(smtp.commands.length, 4);
  assert.equal(challenges.size, 0);
  assert.deepEqual(warning.mock.calls[0].arguments, ['Verification delivery failed (QQ SMTP)']);
});

test('does not enable a code when the server rejects the email after DATA', async (t) => {
  const { service, challenges } = setup(t);
  t.mock.method(Logger.prototype, 'warn', () => {});
  mockSmtp(t, [
    '250 ready\r\n', '334 username\r\n', '334 password\r\n', '235 authorized\r\n',
    '250 OK\r\n', '250 OK\r\n', '354 end with dot\r\n', '550 not accepted\r\n',
  ]);
  await assert.rejects(service.send(recipient, 'register', 'test-localhost', true), { message: '验证码发送失败，请稍后重试。' });
  assert.equal(challenges.size, 0);
});

test('reports PostgreSQL unavailability before attempting to send a registration email', async (t) => {
  const database = { user: { findUnique: async () => { throw Object.assign(new Error('driver failure'), { code: 'P1001' }); } } };
  const send = t.mock.fn();
  const service = new AuthService({ database }, { send });
  await assert.rejects(service.sendCode({ socket: {} }, { channel: 'email', identifier: recipient.value, purpose: 'register' }), (error) => {
    assert.equal(error.getStatus(), 503);
    assert.match(error.message, /PostgreSQL 暂时不可用/);
    return true;
  });
  assert.equal(send.mock.callCount(), 0);
});
