import type { Video } from '@/lib/catalog';

export function FilmSource({ source }: { source: NonNullable<Video['openSource']> }) {
  const { credit, license } = source;
  return <p className="film-source">
    <span>{credit}</span>
    {license.url ? <a className="text-link" href={license.url} target="_blank" rel="noreferrer">{license.label}</a> : <span>{license.label}</span>}
    <a className="text-link" href={source.source} target="_blank" rel="noreferrer">Wikimedia Commons 片源</a>
  </p>;
}
