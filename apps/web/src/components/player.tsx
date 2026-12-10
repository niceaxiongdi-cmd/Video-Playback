'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Film, Maximize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import type { Video } from '@/lib/catalog';
import { getWatchProgress, savePosition } from '@/lib/local-library';
import { automaticQuality, videoConnection } from '@/lib/video-quality';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { authPage } from '@/lib/auth-navigation';
import { VideoArtwork } from './video-artwork';

const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2];
const noQualities = [] as const;

function timestamp(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

type PlaybackPosition = { time: number; playing: boolean; rate: number };

function resumePosition(player: HTMLVideoElement, id: string) {
  const previous = getWatchProgress(id);
  if (previous && !previous.completed && previous.position > 0 && previous.position < player.duration - Math.min(2, player.duration / 10)) {
    player.currentTime = previous.position;
  }
  return player.currentTime;
}

export function Player({ video }: { video: Video }) {
  const { user } = useAccount();
  const counted = useRef(false);
  function recordClick() {
    if (video.clickCount === undefined || counted.current) return;
    counted.current = true;
    void api(`/videos/${video.id}/click`, { method: 'POST' }).catch(() => {});
  }
  return <VideoPlayer key={user ? 'member' : 'guest'} video={video} guest={!user} onPlayback={recordClick} />;
}

function VideoPlayer({ video, guest, onPlayback }: { video: Video; guest: boolean; onPlayback: () => void }) {
  const qualities = useMemo(() => guest ? video.qualities?.filter((option) => option.height <= 1080) ?? noQualities : video.qualities ?? noQualities, [guest, video.qualities]);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [enhanced, setEnhanced] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [height, setHeight] = useState(0);
  const [guestSourceDenied, setGuestSourceDenied] = useState(false);
  const qualityRestricted = guest && (height > 1080 || guestSourceDenied);
  const [quality, setQuality] = useState(0);
  const [activeQuality, setActiveQuality] = useState(() => automaticQuality(qualities));
  const [autoCeiling, setAutoCeiling] = useState(Infinity);
  const [switching, setSwitching] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const playerRef = useRef<HTMLVideoElement>(null);
  const fullScreenRef = useRef<HTMLDivElement>(null);
  const lastSaved = useRef(0);
  const pending = useRef<PlaybackPosition | null>(null);
  const unavailable = useRef(new Set<number>());
  const bufferTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const source = qualities.find((option) => option.height === activeQuality)?.src ?? video.clip;

  const clearBufferTimer = useCallback(() => {
    clearTimeout(bufferTimer.current);
    bufferTimer.current = undefined;
  }, []);

  const changeSource = useCallback((next: number) => {
    const player = playerRef.current;
    if (!player || next === activeQuality) return;
    clearBufferTimer();
    const previous = player.readyState < HTMLMediaElement.HAVE_METADATA ? getWatchProgress(video.id) : undefined;
    pending.current ??= {
      time: previous && !previous.completed ? previous.position : player.currentTime,
      playing: !player.paused && !player.ended,
      rate: player.playbackRate,
    };
    setFailed(false);
    setSwitching(true);
    setActiveQuality(next);
  }, [activeQuality, clearBufferTimer, video.id]);

  useEffect(() => {
    setEnhanced(true);
    const player = playerRef.current;
    if (!player || player.readyState < HTMLMediaElement.HAVE_METADATA) return;
    setHeight(player.videoHeight);
    if (Number.isFinite(player.duration)) {
      setDuration(player.duration);
      setTime(resumePosition(player, video.id));
    }
  }, [video.id]);

  useEffect(() => clearBufferTimer, [clearBufferTimer]);

  useEffect(() => {
    if (quality || switching || !height || !qualities.length) return;
    const connection = videoConnection();
    const available = () => qualities.filter((option) => !unavailable.current.has(option.height));
    changeSource(automaticQuality(available(), connection, autoCeiling));
    const onChange = () => {
      setAutoCeiling(Infinity);
      changeSource(automaticQuality(available(), connection));
    };
    connection?.addEventListener('change', onChange);
    return () => connection?.removeEventListener('change', onChange);
  }, [quality, switching, height, qualities, changeSource, autoCeiling]);

  function storePosition(player: HTMLVideoElement, force = false) {
    if (pending.current || !Number.isFinite(player.duration)) return;
    if (!force && Math.abs(player.currentTime - lastSaved.current) < 5) return;
    lastSaved.current = player.currentTime;
    savePosition(video.id, player.ended ? 0 : player.currentTime, player.duration, player.ended);
  }

  async function togglePlayback() {
    const player = playerRef.current;
    if (!player || pending.current || (guest && player.videoHeight > 1080)) return;
    if (player.paused) {
      try {
        await player.play();
      } catch {
        setMessage('视频暂时无法播放。');
      }
    } else {
      player.pause();
    }
  }

  function changeQuality(next: number) {
    clearBufferTimer();
    setMessage('');
    setQuality(next);
    if (next) {
      unavailable.current.delete(next);
      changeSource(next);
    } else {
      setAutoCeiling(Infinity);
      changeSource(automaticQuality(qualities.filter((option) => !unavailable.current.has(option.height)), videoConnection()));
    }
  }

  function loadMetadata(player: HTMLVideoElement) {
    const total = Number.isFinite(player.duration) ? player.duration : 0;
    setDuration(total);
    setHeight(player.videoHeight);
    if (guest && player.videoHeight > 1080) {
      player.pause();
      pending.current = null;
      setSwitching(false);
      return;
    }
    const restore = pending.current;
    if (restore) {
      const position = Math.min(restore.time, total || restore.time);
      player.currentTime = position;
      player.playbackRate = restore.rate;
      setTime(position);
      pending.current = null;
      setSwitching(false);
      if (restore.playing && (!total || position < total)) {
        void player.play().catch((error: DOMException) => {
          if (error.name !== 'AbortError') setMessage('请点击播放继续观看。');
        });
      } else setPlaying(false);
      return;
    }
    if (total) setTime(resumePosition(player, video.id));
  }

  function mediaError() {
    clearBufferTimer();
    if (activeQuality) {
      unavailable.current.add(activeQuality);
      setQuality(0);
      const available = qualities.filter((option) => !unavailable.current.has(option.height));
      const fallback = automaticQuality(available, videoConnection(), autoCeiling);
      changeSource(fallback);
      setMessage(fallback ? `当前画质加载失败，已改用 ${fallback}p。` : '备用画质加载失败，已切回原画。');
      return;
    }
    pending.current = null;
    setSwitching(false);
    setFailed(true);
    setPlaying(false);
    if (guest && source?.startsWith('/api/')) {
      void fetch(source, { method: 'HEAD', cache: 'no-store' }).then((result) => {
        if (result.status === 403) setGuestSourceDenied(true);
      }).catch(() => {});
    }
  }

  function onBuffering(player: HTMLVideoElement) {
    if (quality || !activeQuality || pending.current || player.paused || player.seeking || player.ended || bufferTimer.current !== undefined) return;
    const lower = qualities.reduce((best, option) => {
      return option.height < activeQuality && !unavailable.current.has(option.height) ? Math.max(best, option.height) : best;
    }, 0);
    if (!lower) return;
    bufferTimer.current = setTimeout(() => {
      bufferTimer.current = undefined;
      if (!player.paused && !player.seeking && player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) setAutoCeiling(lower);
    }, 2000);
  }

  async function fullScreen() {
    const box = fullScreenRef.current;
    const player = playerRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (box?.requestFullscreen) await box.requestFullscreen();
      else if (player?.webkitEnterFullscreen) player.webkitEnterFullscreen();
      else setMessage('当前浏览器无法进入全屏。');
    } catch {
      setMessage('当前浏览器无法进入全屏。');
    }
  }

  return (
    <>
      <div className="player-shell" ref={fullScreenRef}>
        <div className="player">
          {video.clip ? (
            <>
              <video
                ref={playerRef} controls={!enhanced && !guest} playsInline preload="metadata" poster={video.clipPoster ?? video.cover} src={source} aria-label={video.title}
                onError={mediaError}
                onLoadedMetadata={(event) => loadMetadata(event.currentTarget)}
                onDurationChange={(event) => {
                  if (Number.isFinite(event.currentTarget.duration)) setDuration(event.currentTarget.duration);
                }}
                onPlay={(event) => {
                  if (guest && event.currentTarget.videoHeight > 1080) { event.currentTarget.pause(); return; }
                  setPlaying(true); storePosition(event.currentTarget, true);
                }}
                onPlaying={(event) => {
                  clearBufferTimer();
                  if (!guest || event.currentTarget.videoHeight <= 1080) onPlayback();
                }}
                onWaiting={(event) => onBuffering(event.currentTarget)}
                onTimeUpdate={(event) => { if (!pending.current) setTime(event.currentTarget.currentTime); storePosition(event.currentTarget); }}
                onPause={(event) => { clearBufferTimer(); setPlaying(false); storePosition(event.currentTarget, true); }}
                onEnded={(event) => { clearBufferTimer(); setPlaying(false); storePosition(event.currentTarget, true); }}
                onVolumeChange={(event) => { setVolume(event.currentTarget.volume); setMuted(event.currentTarget.muted); }}
                onClick={enhanced ? () => void togglePlayback() : undefined}
              />
              {time === 0 && !playing && !failed && video.tile !== undefined && <div className="player-art"><VideoArtwork video={video} eager /></div>}
              {enhanced && !qualityRestricted && !playing && !failed && !switching && <button type="button" className="video-play-center" aria-label="播放视频" onClick={() => void togglePlayback()}><Play size={26} fill="currentColor" /></button>}
            </>
          ) : (
            <>
              <VideoArtwork video={video} eager />
              <div className="player-overlay">
                <Film size={28} /><b>这部作品暂无可播放视频</b>
              </div>
            </>
          )}
        </div>
        {enhanced && video.clip && (
          <div className="player-controls">
            <input className="player-seek" aria-label="播放进度" type="range" min={0} max={duration || 1} step="any" disabled={!duration || switching}
              value={Math.min(time, duration)} onChange={(event) => {
                const player = playerRef.current;
                if (!player) return;
                player.currentTime = Number(event.target.value);
                setTime(player.currentTime);
              }} />
            <div className="player-control-row">
              <button type="button" className="icon-button" aria-label={playing ? '暂停' : '播放'} disabled={failed || switching || qualityRestricted} onClick={() => void togglePlayback()}>{playing ? <Pause size={19} /> : <Play size={19} />}</button>
              <button type="button" className="icon-button" aria-label={muted || volume === 0 ? '取消静音' : '静音'} onClick={() => {
                if (!playerRef.current) return;
                const player = playerRef.current;
                if (player.volume === 0) player.volume = 1;
                else player.muted = !player.muted;
              }}>{muted || volume === 0 ? <VolumeX size={19} /> : <Volume2 size={19} />}</button>
              <input className="player-volume" aria-label="音量" type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} onChange={(event) => {
                if (!playerRef.current) return;
                playerRef.current.muted = false;
                playerRef.current.volume = Number(event.target.value);
              }} />
              <span className="player-time">{timestamp(time)} / {timestamp(Math.round(duration))}</span>
              <label className="player-rate"><span className="sr-only">播放倍速</span><select defaultValue={1} disabled={switching} onChange={(event) => {
                if (playerRef.current) playerRef.current.playbackRate = Number(event.target.value);
              }}>{playbackRates.map((rate) => <option key={rate} value={rate}>{rate}×</option>)}</select></label>
              {qualities.length > 0 ? <label className="player-quality">
                <span className="sr-only">画质</span>
                <select value={quality} onChange={(event) => changeQuality(Number(event.target.value))} disabled={switching} aria-busy={switching}>
                  <option value={0}>自动{!quality && activeQuality > 0 ? `（${activeQuality}p）` : ''}</option>
                  {qualities.map((option) => <option key={option.height} value={option.height}>{option.height}p</option>)}
                </select>
              </label> : height > 0 && <span className="player-definition" title="此视频提供原画">原画 {height}p</span>}
              <button type="button" className="icon-button" aria-label="切换全屏" onClick={() => void fullScreen()}><Maximize size={18} /></button>
            </div>
          </div>
        )}
      </div>
      {failed && !qualityRestricted && video.clip && <p role="alert" className="media-error">视频加载失败。 {video.clip.startsWith('/') ? <a className="text-link" href={video.clip}>打开原始媒体</a> : <Link className="text-link" href="/watch/polar-night">打开本地样片</Link>}</p>}
      {message && <p className="form-status" role="status">{message}</p>}
      {qualityRestricted && <p className="form-status" role="status">游客最高可观看 1080p。 <Link className="text-link" href={authPage('/login', `/watch/${video.id}`)}>登录后观看原画</Link></p>}
    </>
  );
}
