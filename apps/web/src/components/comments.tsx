'use client';

import { useAccount } from '@/lib/account';
import { useLibrary } from '@/lib/local-library';
import { OnlineComments } from './online-comments';

export function Comments({ videoId, persisted, count, onCount }: { videoId: string; persisted: boolean; count: number | null; onCount: (count: number) => void }) {
  return <>
    <OnlineComments videoId={videoId} count={count} onCount={onCount} />
    {!persisted && <LocalCommentHistory videoId={videoId} />}
  </>;
}

function LocalCommentHistory({ videoId }: { videoId: string }) {
  const { comments } = useLibrary();
  const { user } = useAccount();
  const entries = comments.filter((comment) => comment.videoId === videoId);
  if (!user || !entries.length) return null;

  return <details className="watch-details">
    <summary>此浏览器的旧评论</summary>
    <ul className="comment-list">
      {entries.map(({ id, author, text, createdAt }) => <li key={id}>
        <span className="comment-avatar">{Array.from(author)[0]}</span>
        <div>
          <strong>{author}</strong>
          <time dateTime={new Date(createdAt).toISOString()}>{new Date(createdAt).toLocaleDateString('zh-CN')}</time>
          <p>{text}</p>
        </div>
      </li>)}
    </ul>
  </details>;
}
