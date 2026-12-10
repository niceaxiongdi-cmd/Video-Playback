const maxUid = 9223372036854775807n;

function parseUid(value) {
  const digits = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof digits !== 'string' || !/^\d{1,19}$/.test(digits)) return null;
  const uid = BigInt(digits);
  return uid > 0n && uid <= maxUid ? uid : null;
}

function formatUid(uid) {
  return String(uid).padStart(9, '0');
}

module.exports = { parseUid, formatUid };
