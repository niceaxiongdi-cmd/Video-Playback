const { Readable } = require('node:stream');
const { MediaJobs } = require('../../dist/ai/media-jobs.js');

// No connection to production Redis, database or object storage.
function mediaFixture() {
  const values = new Map(), objects = new Map();
  const redis = {
    get: async key => values.get(key) ?? null,
    mget: async (...keys) => keys.map(k => values.get(k) ?? null),
    set: async (key, value, _ex, _seconds, nx) => {
      if (nx === 'NX' && values.has(key)) return null;
      values.set(key, value); return 'OK';
    },
    del: async key => Number(values.delete(key)),
    eval: async (script, _count, key, token) => {
      if (script.includes("'incr'")) { const n = Number(values.get(key) || 0) + 1; values.set(key, String(n)); return n; }
      if (values.get(key) !== token) return 0;
      if (script.includes("'expire'")) return 1;
      values.delete(key); return 1;
    },
  };
  let published = true;
  const source = { id: 'source-a', bucket: 'original', objectKey: 'original.wav' };
  const infra = { mediaBucket: 'media', redis, database: { video: { findFirst: async ({ where }) => {
    if (where.status !== 'PUBLISHED' || where.deletedAt !== null) throw Error('Missing visibility guard');
    return published ? { uploaderId: 'owner', title: '时间轴测试', durationMs: 3600000, files: [{ ...source }] } : null;
  } } }, storage: {
    statObject: async (bucket, key) => {
      if (!objects.has(bucket + '/' + key)) throw Object.assign(Error('Missing'), { code: 'NotFound' });
    },
    getObject: async (bucket, key) => Readable.from([objects.get(bucket + '/' + key)]),
    putObject: async (bucket, key, data) => objects.set(bucket + '/' + key, data),
  } };
  return { infra, values, objects, source, jobs: new MediaJobs(infra), hide: () => { published = false; } };
}
module.exports = { mediaFixture };
