import { permanentRedirect } from 'next/navigation';

export default async function FormerVideoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  permanentRedirect(`/watch/${encodeURIComponent(id)}`);
}
