const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { test } = require('node:test');
const { hashRefreshToken, readAccess, refreshHash, setSessionCookies, signingKey } = require('../dist/session-token.js');

test('session cookies expire, and access JWTs reject tampering and unexpected claims', (t) => {
  const now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const secret = 'test-only-signing-secret-64-placeholder-bytes-never-used-in-prod';
  const userId = '5503be9d-d76e-4154-8dd5-b6fdd0adbdc3';
  const refresh = 'af'.repeat(32);
  const tokenHash = hashRefreshToken(refresh);
  const expiresAt = new Date(now + 7 * 86400_000);
  const cookieRequest = (cookie) => ({ headers: { cookie } });
  const reader = (jwt, time = now) => readAccess(cookieRequest(`frame_access=${jwt}`), time);
  let cookies;
  const response = { setHeader(name, value) { assert.equal(name, 'Set-Cookie'); cookies = value; } };

  const previous = process.env.SESSION_JWT_SECRET;
  process.env.SESSION_JWT_SECRET = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.SESSION_JWT_SECRET;
    else process.env.SESSION_JWT_SECRET = previous;
  });

  setSessionCookies(response, { userId, token: refresh, tokenHash, expiresAt, key: signingKey() });
  assert.equal(cookies.length, 2);
  assert.ok(cookies.every((cookie) => cookie.includes('; HttpOnly; SameSite=Lax')));
  const access = cookies[0].split(';')[0].slice('frame_access='.length);
  assert.match(cookies[0], /Max-Age=900$/);
  assert.match(cookies[1], /Max-Age=604800$/);
  assert.equal(refreshHash(cookieRequest(cookies[1].split(';')[0])), tokenHash);
  assert.deepEqual(reader(access), { sub: userId, sid: tokenHash });
  assert.equal(reader(access, now + 900_000), null);
  assert.equal(reader(access, now - 1000), null);
  assert.equal(reader(access + 'A'), null);

  const [header, payload] = access.split('.');
  function signed(head, body) {
    const content = `${head}.${body}`;
    return `${content}.${createHmac('sha256', secret).update(content).digest('base64url')}`;
  }
  const otherAlgorithm = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  assert.equal(reader(signed(otherAlgorithm, payload)), null);
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  const otherAudience = Buffer.from(JSON.stringify({ ...claims, aud: 'other-app' })).toString('base64url');
  assert.equal(reader(signed(header, otherAudience)), null);

  setSessionCookies(response, { userId, token: refresh, tokenHash, expiresAt: new Date(now + 2000), key: signingKey() });
  assert.ok(cookies.every((cookie) => cookie.endsWith('Max-Age=2')));
  setSessionCookies(response);
  assert.ok(cookies.every((cookie) => cookie.endsWith('Max-Age=0')));
});
