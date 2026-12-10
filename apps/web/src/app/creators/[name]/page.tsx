import { notFound } from 'next/navigation';
import { VideoGrid } from '@/components/video-card';
import { videos } from '@/lib/catalog';

export default async function BuiltInCreatorPage({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const works = videos.filter((video) => video.creator === name);
  if (!works.length) notFound();
  return <section className="inner-page">
    <header className="page-heading"><h1>{name}</h1></header>
    <VideoGrid videos={works} />
  </section>;
}
