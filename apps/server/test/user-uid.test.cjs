const assert = require('node:assert/strict');
const { test } = require('node:test');
const { formatUid, parseUid } = require('@platform/shared/user-uid.js');

test('UIDs preserve old links, zero padding and decimal width after rollover', () => {
  assert.equal(formatUid(parseUid('1')), '000000001');
  assert.equal(parseUid('000000001'), 1n);
  assert.equal(formatUid(999999999n), '999999999');
  assert.equal(formatUid(1000000000n), '1000000000');
  assert.equal(formatUid(10000000000n), '10000000000');
  assert.equal(parseUid('9007199254740993'), 9007199254740993n);
  assert.equal(parseUid('9223372036854775808'), null);
  assert.equal(parseUid('000000000'), null);
});
