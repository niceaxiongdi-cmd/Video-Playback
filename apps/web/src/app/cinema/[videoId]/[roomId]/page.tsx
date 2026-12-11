import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Cinema } from '@/components/cinema';
import { FilmSource } from '@/components/film-source';
import { getCatalogVideo } from '@/lib/server-catalog';

export const dynamic = 'force-dynamic';
export const metadata = { title: '私人影院' };

export default async function CinemaPage({ params, searchParams }: {
  params: Promise<{ videoId: string; roomId: string }>;
  searchParams: Promise<{ start?: string }>;
}) {
  const { roomId, videoId } = await params;
  const { start } = await searchParams;
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(roomId)) notFound();
  const video = await getCatalogVideo(videoId);
  if (!video?.clip) notFound();

  return <section className="panel watch-page">
    <header className="cinema-heading">
      <h1>{video.title}</h1>
      <Link href={'/watch/' + video.id} className="button button-subtle">返回视频页</Link>
    </header>
    <Cinema video={video} roomId={roomId} autoStart={start === '1'} />
    {video.openSource && <FilmSource source={video.openSource} />}
  </section>;
}
