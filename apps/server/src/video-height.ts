type ReadMedia = (offset: number, bytes: number) => Promise<Buffer>;

function atom(data: Buffer, offset: number, limit: number) {
  if (offset + 8 > data.length) return;
  const size32 = data.readUInt32BE(offset);
  const header = size32 === 1 ? 16 : 8;
  if (offset + header > data.length) return;
  const size = size32 === 1 ? Number(data.readBigUInt64BE(offset + 8)) : size32 || limit;
  if (!Number.isSafeInteger(size) || size < header || size > limit) return;
  return { type: data.toString('ascii', offset + 4, offset + 8), header, size };
}

function* atoms(data: Buffer) {
  for (let offset = 0; offset < data.length;) {
    const entry = atom(data, offset, data.length - offset);
    if (!entry) return;
    yield { type: entry.type, body: data.subarray(offset + entry.header, offset + entry.size) };
    offset += entry.size;
  }
}

async function mp4Height(size: number, read: ReadMedia) {
  for (let offset = 0, inspected = 0; offset < size && inspected < 32; inspected++) {
    const entry = atom(await read(offset, Math.min(16, size - offset)), 0, size - offset);
    if (!entry) return;
    if (entry.type === 'moov') {
      if (entry.size > 4 * 1024 ** 2 || entry.size === entry.header) return;
      const movie = await read(offset + entry.header, entry.size - entry.header);
      let height = 0;
      for (const track of atoms(movie)) {
        if (track.type !== 'trak') continue;
        const parts = [...atoms(track.body)];
        const media = parts.find((part) => part.type === 'mdia')?.body;
        const handler = media && [...atoms(media)].find((part) => part.type === 'hdlr')?.body;
        if (handler?.toString('ascii', 8, 12) !== 'vide') continue;
        const header = parts.find((part) => part.type === 'tkhd')?.body;
        const heightOffset = header?.[0] === 1 ? 92 : 80;
        if (!header || ![0, 1].includes(header[0]) || header.length < heightOffset + 4) return;
        height = Math.max(height, Math.ceil(header.readUInt32BE(heightOffset) / 65536));
      }
      return height || undefined;
    }
    offset += entry.size;
  }
}

function vint(data: Buffer, offset: number, keepMarker = false) {
  const first = data[offset];
  if (!first) return;
  let mask = 128;
  let length = 1;
  while (!(first & mask)) { mask >>= 1; length++; }
  if (offset + length > data.length || (keepMarker && length > 4)) return;
  let value = BigInt(keepMarker ? first : first & (mask - 1));
  for (let i = 1; i < length; i++) value = (value << 8n) | BigInt(data[offset + i]);
  const unknown = !keepMarker && value === (1n << BigInt(length * 7)) - 1n;
  return { length, value: unknown ? Infinity : Number(value) };
}

function* elements(data: Buffer, segment = false) {
  for (let offset = 0; offset < data.length;) {
    const id = vint(data, offset, true);
    const size = id && vint(data, offset + id.length);
    if (!id || !size) return;
    const start = offset + id.length + size.length;
    const end = start + size.value;
    if (end > data.length && (!segment || id.value !== 0x18538067)) return;
    yield { id: id.value, body: data.subarray(start, Math.min(end, data.length)) };
    offset = end;
  }
}

function webmHeight(data: Buffer) {
  const segment = [...elements(data, true)].find((entry) => entry.id === 0x18538067);
  const tracks = segment && [...elements(segment.body)].find((entry) => entry.id === 0x1654ae6b);
  if (!tracks) return;
  let height = 0;
  for (const track of elements(tracks.body)) {
    if (track.id !== 0xae) continue;
    const video = [...elements(track.body)].find((entry) => entry.id === 0xe0);
    if (!video) continue;
    const pixelHeight = [...elements(video.body)].find((entry) => entry.id === 0xba)?.body;
    if (!pixelHeight?.length || pixelHeight.length > 4) return;
    height = Math.max(height, pixelHeight.readUIntBE(0, pixelHeight.length));
  }
  return height || undefined;
}

export async function videoHeight(contentType: string | null, size: number, read: ReadMedia) {
  if (size <= 0) return;
  return contentType === 'video/webm' ? webmHeight(await read(0, Math.min(size, 256 * 1024))) : mp4Height(size, read);
}
