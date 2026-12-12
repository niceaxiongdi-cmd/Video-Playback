'use client';

import type { VideoRecord } from '@platform/shared';
import Link from 'next/link';
import { ClipboardCheck, FileVideo, ImageIcon, UploadCloud, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useAccount } from '@/lib/account';
import { api, uploadSource } from '@/lib/api';
import { categories } from '@/lib/catalog';
import { type Draft, useLibrary } from '@/lib/local-library';

function mediaType(file: File) {
  if (file.type === 'video/mp4' || file.type === 'video/webm') return file.type;
  if (/\.mp4$/i.test(file.name)) return 'video/mp4';
  if (/\.webm$/i.test(file.name)) return 'video/webm';
  return '';
}

function Editor({ draft, legacy }: { draft?: VideoRecord; legacy?: Draft }) {
  const { user, loading, error } = useAccount();
  const [savedId, setSavedId] = useState(draft?.id);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState('');
  const [previewFrame, setPreviewFrame] = useState('');
  const [cover, setCover] = useState<File>();
  const [coverPreview, setCoverPreview] = useState('');
  const [coverRemoved, setCoverRemoved] = useState(false);
  const [dimensions, setDimensions] = useState('');
  const [dragging, setDragging] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [saved, setSaved] = useState<'draft' | 'review'>();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number>();
  const initial = draft ?? legacy;

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!cover) return;
    const url = URL.createObjectURL(cover);
    setCoverPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [cover]);

  function chooseCover(candidate: File | undefined) {
    if (!candidate || busy) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(candidate.type) ||
        !candidate.size || candidate.size > 10 * 1024 ** 2) {
      setFeedback('请选择 10 MiB 以内的 JPG、PNG 或 WebP 封面。');
      return;
    }
    setCover(candidate);
    setCoverRemoved(false);
    setFeedback('');
  }

  function choose(candidate: File | undefined) {
    if (!candidate || busy) return;
    if (!candidate.size || !mediaType(candidate) || candidate.size > 100 * 1024 ** 2) {
      setFeedback('请选择 100 MiB 以内的 MP4 或 WebM 文件。');
      return;
    }
    setFile(candidate);
    setPreviewFrame('');
    setDimensions('');
    setFeedback('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!user) { setFeedback(error || '请先登录再保存或提交视频。'); return; }
    const form = new FormData(event.currentTarget);
    const review = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'review';
    if (review && !file && !draft?.mediaUrl) {
      setFeedback('请先选择视频文件。');
      return;
    }
    const tags = [...new Set(String(form.get('tags') ?? '').split(/[,，]/).map((tag) => tag.trim()).filter(Boolean))];
    if (tags.length > 5 || tags.some((tag) => tag.length > 20)) {
      setFeedback('最多填写 5 个标签，每个标签不超过 20 个字符。');
      return;
    }
    setBusy(true);
    setFeedback('');
    try {
      const video = await api<VideoRecord>(savedId ? `/videos/${savedId}` : '/videos', {
        method: savedId ? 'PATCH' : 'POST', body: {
          title: form.get('title'), description: form.get('description'), category: form.get('category'), tags,
          seriesName: form.get('seriesName'), episodeNumber: form.get('episodeNumber') ? Number(form.get('episodeNumber')) : null,
        },
      });
      setSavedId(video.id);
      if (cover) {
        await api(`/videos/${video.id}/poster`, { method: 'PUT', body: cover });
      } else if (coverRemoved) {
        await api(`/videos/${video.id}/poster`, { method: 'DELETE' });
      }
      if (review) {
        if (file) {
          setProgress(0);
          await uploadSource(video.id, file, mediaType(file), setProgress);
        } else {
          await api(`/videos/${video.id}/submit`, { method: 'POST' });
        }
      }
      setSaved(review ? 'review' : 'draft');
    } catch (error) {
      setFeedback((error as Error).message);
    } finally {
      setBusy(false);
      setProgress(undefined);
    }
  }

  if (saved) return (
    <div className="panel upload-success">
      <ClipboardCheck size={33} />
      <h2>{saved === 'draft' ? '已保存草稿' : '已提交审核'}</h2>
      <p>{saved === 'draft' ? '草稿已保存作品信息。提交审核时请选择视频文件。' : '管理员通过后，视频会出现在首页和搜索结果中。'}</p>
      <div className="form-actions">
        <Link className="button button-primary" href="/profile?tab=drafts">查看我的作品</Link>
        <Link className="button button-subtle" href="/">返回首页</Link>
      </div>
    </div>
  );

  if (draft && draft.status !== 'DRAFT' && draft.status !== 'REJECTED') return (
    <div className="empty-state"><p>这份作品当前无法编辑。</p><Link className="button button-subtle" href="/profile?tab=drafts">返回我的作品</Link></div>
  );

  const fileName = file?.name ?? draft?.sourceName;
  const customCover = cover ? coverPreview : coverRemoved ? null : draft?.hasCustomPoster ? draft.posterUrl : null;
  const coverImage = customCover || previewFrame;
  return (
    <form className="upload-layout stack-form" method="post" onSubmit={submit}>
      <div className="upload-drop-column">
        {fileName ? (
          <div className="file-preview">
            <video src={file ? preview || undefined : draft?.mediaUrl ?? undefined} controls playsInline preload={file ? 'auto' : 'metadata'} aria-label="视频预览"
              onLoadedMetadata={(event) => {
                const video = event.currentTarget;
                const duration = Number.isFinite(video.duration) ? ` · ${Math.round(video.duration)} 秒` : '';
                setDimensions(`${video.videoWidth} × ${video.videoHeight}${duration}`);
              }} onLoadedData={(event) => {
                const video = event.currentTarget;
                if (!file || !video.videoWidth || !video.videoHeight) return;
                const frame = document.createElement('canvas');
                const scale = Math.min(1, 320 / video.videoWidth, 180 / video.videoHeight);
                frame.width = Math.max(1, Math.round(video.videoWidth * scale));
                frame.height = Math.max(1, Math.round(video.videoHeight * scale));
                const context = frame.getContext('2d');
                if (context) {
                  context.drawImage(video, 0, 0, frame.width, frame.height);
                  setPreviewFrame(frame.toDataURL('image/webp', .8));
                }
              }} onError={() => setFeedback('浏览器无法预览此文件，请检查编码格式。')} />
            <div><FileVideo size={20} /><span>{fileName}<small>{[file ? `${(file.size / 1024 ** 2).toFixed(1)} MiB` : '', dimensions].filter(Boolean).join(' · ')}</small></span>
              {file && <button className="icon-button" type="button" disabled={busy} onClick={() => { setFile(undefined); setPreview(''); setPreviewFrame(''); setDimensions(''); setFeedback(''); }} aria-label="移除文件"><X size={18} /></button>}
            </div>
          </div>
        ) : null}
        {!file && <label className="dropzone" data-dragging={dragging}
          onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); choose(event.dataTransfer.files[0]); }}>
          <input className="sr-only" type="file" accept="video/mp4,video/webm,.mp4,.webm" disabled={busy} onChange={(event) => choose(event.target.files?.[0])} />
          <UploadCloud size={62} strokeWidth={1.35} /><strong>{fileName ? '选择替换视频' : '点击选择或拖放视频到这里'}</strong><span>支持 MP4 和 WebM，单个文件最大 100 MiB</span>
        </label>}
        {legacy && !file && <p className="upload-helper">本机草稿原先选择了 {legacy.fileName}，请重新选择文件。</p>}
        {progress !== undefined && <p className="upload-helper" role="status">{progress < 100 ? `上传中 ${progress}%` : '上传完成，正在保存并提交审核…'}</p>}
      </div>
      <div className="upload-fields">
        <label><span className="required-field">标题</span><input name="title" placeholder="输入视频标题" defaultValue={initial?.title} maxLength={160} required disabled={busy} /></label>
        <label><span>简介</span><textarea name="description" placeholder="介绍一下你的视频内容…" rows={4} maxLength={2000} defaultValue={initial?.description} disabled={busy} /></label>
        <label><span className="required-field">分区</span><select name="category" defaultValue={initial?.category ?? ''} required disabled={busy}>
          <option value="" disabled hidden>请选择视频分区</option>
          {categories.slice(1).map((category) => <option key={category}>{category}</option>)}
        </select></label>
        <label><span>标签</span><input name="tags" maxLength={110} placeholder="用逗号分隔，最多 5 个" defaultValue={initial?.tags.join(', ')} disabled={busy} /></label>
        <label><span>系列名称（选填）</span><input name="seriesName" maxLength={120} placeholder="同一系列请填写同一个名称" defaultValue={draft?.seriesName ?? ''} disabled={busy} /></label>
        <label><span>第几集（选填）</span><input name="episodeNumber" type="number" min={1} max={9999} step={1} defaultValue={draft?.episodeNumber ?? ''} disabled={busy} /></label>
        <div className="upload-field-row"><strong>封面</strong><div>
          <div className="cover-preview">
            <span>{coverImage ? <img src={coverImage} alt="封面预览" /> : <ImageIcon size={20} aria-hidden="true" />}</span>
            <p className="upload-helper">{customCover ? '自定义封面' : '未选择时使用视频第一个有画面的帧'}</p>
          </div>
          <label><span>选择自定义封面（选填）</span>
            <input type="file" aria-label="选择自定义封面" accept="image/jpeg,image/png,image/webp"
              disabled={busy} onChange={(event) => { chooseCover(event.target.files?.[0]); event.target.value = ''; }} />
          </label>
          {(cover || customCover) && <button type="button" className="button button-subtle" disabled={busy}
            onClick={() => { setCover(undefined); setCoverPreview(''); setCoverRemoved(true); }}>移除封面</button>}
        </div></div>
        <div className="upload-field-row"><strong>可见性</strong><div className="upload-visibility"><span aria-hidden="true" />审核后公开</div></div>
        {!loading && !user && <p className="upload-helper">{error || '登录后可保存草稿或提交审核。'} <Link className="text-link" href="/login">去登录</Link></p>}
        <div className="form-actions">
          <button type="submit" className="button button-subtle" name="action" value="draft" disabled={busy || loading}>保存草稿</button>
          <button type="submit" className="button button-blue" name="action" value="review" disabled={busy || loading}><UploadCloud size={17} /> 提交审核</button>
        </div>
        {feedback && <p className="form-status" role="alert">{feedback}</p>}
      </div>
    </form>
  );
}

function SavedEditor({ id }: { id: string }) {
  const [draft, setDraft] = useState<VideoRecord>();
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<VideoRecord>(`/videos/mine/${encodeURIComponent(id)}`, { signal: controller.signal }).then(setDraft).catch((error: Error) => {
      if (!controller.signal.aborted) setFeedback(error.message);
    });
    return () => controller.abort();
  }, [id]);
  if (feedback) return <div className="empty-state"><p role="alert">{feedback}</p><Link className="button button-subtle" href="/profile?tab=drafts">返回我的作品</Link></div>;
  return draft ? <Editor draft={draft} /> : <p role="status">正在加载作品…</p>;
}

export function UploadForm({ draftId }: { draftId?: string }) {
  const { user, loading, error } = useAccount();
  const { drafts } = useLibrary();
  if (!draftId) return <Editor key={user?.id ?? 'guest'} />;
  if (loading) return <p role="status">正在检查登录状态…</p>;
  if (!user) return <div className="empty-state"><p>{error || '登录后即可上传视频。'}</p><Link className="button button-primary" href="/login">去登录</Link></div>;
  const legacy = drafts.find((item) => item.id === draftId);
  const key = `${user.id}:${draftId ?? 'new'}`;
  return draftId && !legacy ? <SavedEditor key={key} id={draftId} /> : <Editor key={key} legacy={legacy} />;
}
