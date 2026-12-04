import type { Metadata } from 'next';
import { UploadForm } from '@/components/upload-form';
import { mascotArtwork } from '@/lib/catalog';

export const metadata: Metadata = { title: '上传视频' };

export default async function UploadPage({ searchParams }: { searchParams: Promise<{ draft?: string }> }) {
  const { draft } = await searchParams;

  return (
    <section className="panel upload-page" aria-labelledby="upload-heading">
      <div className="upload-illustration" aria-hidden="true"><img src={mascotArtwork} alt="" /></div>
      <div className="upload-workspace">
        <header className="page-heading"><h1 id="upload-heading">{draft ? '编辑作品' : '上传视频'}</h1></header>
        <UploadForm draftId={typeof draft === 'string' ? draft : undefined} />
      </div>
    </section>
  );
}
