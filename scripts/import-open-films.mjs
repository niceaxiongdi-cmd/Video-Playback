import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

const catalog = new URL('../packages/shared/open-films.json', import.meta.url);
const endpoint = 'https://commons.wikimedia.org/w/api.php';
const batchSize = 4;
const userAgent = 'SoraPlayOpenFilms/1.0 (Wikimedia Commons film catalog import)';

function sourceUrl(value, hosts) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !hosts.includes(url.hostname) || url.username || url.password || url.port) {
    throw new Error('Unexpected URL in the Commons response.');
  }
  url.search = '';
  url.hash = '';
  return url.href;
}

async function readBatch(films) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    titles: films.map(({ file }) => 'File:' + file).join('|'),
    prop: 'imageinfo|videoinfo',
    iiprop: 'url|mime|size|extmetadata',
    iiextmetadatafilter: 'License|Restrictions',
    iiurlwidth: '640',
    viprop: 'derivatives',
    maxlag: '5',
  });
  const response = await fetch(endpoint + '?' + params, {
    headers: { Accept: 'application/json', 'User-Agent': userAgent },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error('Wikimedia Commons returned HTTP ' + response.status + '.');
  const data = await response.json();
  if (!Array.isArray(data.query?.pages)) throw new Error('Unexpected response from Wikimedia Commons.');
  return new Map(data.query.pages.map((page) => [page.title, page]));
}

function updateFilm(film, page) {
  const info = page?.imageinfo?.[0];
  if (info?.extmetadata?.License?.value !== film.license.id || info.extmetadata.Restrictions?.value?.trim()) {
    throw new Error('Review the license and restrictions for ' + film.file + '.');
  }
  if (!info.mime?.startsWith('video/') || !Number.isFinite(info.duration) || info.duration <= 0) {
    throw new Error('Missing video metadata for ' + film.file + '.');
  }

  const qualities = [];
  for (const version of page.videoinfo?.[0]?.derivatives ?? []) {
    const label = /^(240|360|480|720|1080)p\.vp9\.webm$/.exec(version.transcodekey);
    if (!label || !Number.isFinite(version.height) || version.height > 1080) continue;
    qualities.push({ height: Number(label[1]), src: sourceUrl(version.src, ['upload.wikimedia.org']) });
  }
  qualities.sort((a, b) => a.height - b.height);
  const preferred = qualities.find(({ height }) => height === 480) ?? qualities[0];
  if (!preferred && (!Number.isFinite(info.height) || info.height > 1080)) {
    throw new Error('No playback source up to 1080p for ' + film.file + '.');
  }
  return {
    ...film,
    seconds: Math.round(info.duration),
    source: sourceUrl(info.descriptionurl, ['commons.wikimedia.org']),
    cover: sourceUrl(info.thumburl, ['upload.wikimedia.org', 'thumb.wikimedia.org']),
    clip: preferred?.src ?? sourceUrl(info.url, ['upload.wikimedia.org']),
    qualities,
  };
}

try {
  const films = JSON.parse(await readFile(catalog, 'utf8'));
  const updated = [];
  for (let offset = 0; offset < films.length; offset += batchSize) {
    const batch = films.slice(offset, offset + batchSize);
    const pages = await readBatch(batch);
    for (const film of batch) updated.push(updateFilm(film, pages.get('File:' + film.file)));
  }
  const temporary = new URL('./open-films.' + randomUUID() + '.tmp', catalog);
  try {
    await writeFile(temporary, JSON.stringify(updated, null, 2) + '\n', { flag: 'wx' });
    await rename(temporary, catalog);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log('Updated ' + updated.length + ' open films from Wikimedia Commons.');
} catch (error) {
  console.error('Could not refresh the open film catalog. ' + error.message);
  process.exitCode = 1;
}
