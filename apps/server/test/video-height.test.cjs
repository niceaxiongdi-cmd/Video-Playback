const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { videoHeight } = require('../dist/video-height.js');

function height(type, file) {
  return videoHeight(type, file.length, async (offset, length) => file.subarray(offset, offset + length));
}

function atom(type, ...parts) {
  const body = Buffer.concat(parts);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8);
  header.write(type, 4, 'ascii');
  return Buffer.concat([header, body]);
}

test('reads MP4 track height after a media atom for both track-header versions', async () => {
  for (const version of [0, 1]) {
    const track = Buffer.alloc(version ? 96 : 84);
    track[0] = version;
    track.writeUInt32BE(1920 * 65536, track.length - 8);
    track.writeUInt32BE(1080 * 65536, track.length - 4);
    const mediaHandler = Buffer.from('\0\0\0\0\0\0\0\0vide');
    const movie = atom('moov', atom('trak', atom('tkhd', track), atom('mdia', atom('hdlr', mediaHandler))));
    const file = Buffer.concat([atom('mdat', Buffer.alloc(200)), movie]);
    assert.equal(await height('video/mp4', file), 1080);
  }
});

test('reads WebM track height and cannot approve missing dimensions', async () => {
  const file = readFileSync(resolve(__dirname, '../../web/public/media/sora-spring-1080p.webm'));
  assert.equal(await height('video/webm', file), 1080);
  assert.equal(await height('video/webm', file.subarray(0, 32)), undefined);
  assert.equal(await height('video/mp4', atom('mdat', Buffer.alloc(40))), undefined);
});
