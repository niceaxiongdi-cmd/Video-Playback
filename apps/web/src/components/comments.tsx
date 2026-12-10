'use client';

import { Send } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { addComment, useLibrary } from '@/lib/local-library';
import { useAccount } from '@/lib/account';
import { mascotArtwork } from '@/lib/catalog';
import { OnlineComments } from './online-comments';
import { CommentLogin } from './comment-login';

export function Comments({ videoId, persisted, count, onCount }: { videoId: string; persisted: boolean; count: number | null; onCount: (count: number) => void }) {
  return persisted ? <OnlineComments videoId={videoId} count={count} onCount={onCount} /> : <SampleComments videoId={videoId} />;
}

function SampleComments({ videoId }: { videoId: string }) {
  const { comments } = useLibrary();
  const { user } = useAccount();
  const entries = comments.filter((comment) => comment.videoId === videoId);
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const comment = text.trim();
    if (!user || !comment) return;
    if (addComment(videoId, comment, user.displayName)) {
      setText('');
      setFeedback('已发布本机评论。');
    } else {
      setFeedback('浏览器无法保存评论。');
    }
  }

  return (
    <section id="watch-comments" className="watch-comments" aria-labelledby="comments-title">
      <div className="section-heading">
        <h2 id="comments-title">评论 <span>（{entries.length}）</span></h2>
      </div>
      {user && <form className="comment-form" onSubmit={submit} method="post">
        <img className="comment-avatar" src={mascotArtwork} alt="" width={38} height={38} />
        <label className="sr-only" htmlFor="comment-text">发表评论</label>
        <textarea id="comment-text" rows={1} value={text} onChange={(event) => setText(event.target.value)} maxLength={300} placeholder="分享你的观看感受…" />
        <button className="button button-primary" type="submit" disabled={!text.trim()}><Send size={15} /> 发送</button>
      </form>}
      {feedback && <p role="status" className="form-status">{feedback}</p>}
      {entries.length ? (
        <ul className="comment-list">
          {(user ? entries : entries.slice(0, 3)).map(({ id, author, text: content, createdAt }) => (
            <li key={id}><span className="comment-avatar">{Array.from(author)[0]}</span><div><strong>{author}</strong><time dateTime={new Date(createdAt).toISOString()}>{new Date(createdAt).toLocaleDateString('zh-CN')}</time><p>{content}</p></div></li>
          ))}
        </ul>
      ) : <p className="comment-empty">还没有评论。</p>}
      {!user && <CommentLogin />}
    </section>
  );
}
