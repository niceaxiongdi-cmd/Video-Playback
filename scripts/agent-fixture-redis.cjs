// An isolated, expiring Redis double for virtual-account dialogue tests.
module.exports = function fixtureRedis() {
  const values = new Map();
  const get = async key => {
    const item = values.get(key);
    if (!item || item.expires <= Date.now()) { values.delete(key); return null; }
    return item.value;
  };
  const set = async (key, value, _ex, seconds, nx) => {
    if (nx === 'NX' && await get(key) !== null) return null;
    values.set(key, { value, expires: Date.now() + seconds * 1000 });
    return 'OK';
  };
  return { values, get, set, hgetall: async () => ({}), hlen: async () => 0,
    eval: async (_script, count, ...args) => {
      if (count === 2) {
        const [key, lock, token, value] = args;
        if (await get(lock) !== token) return 0;
        await set(key, value, 'EX', 1800); values.delete(lock); return 1;
      }
      const [key, token] = args;
      if (await get(key) !== token) return 0;
      values.delete(key); return 1;
    } };
};
