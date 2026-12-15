'use client';

import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CinemaPlayback } from '@platform/shared';
import Link from 'next/link';
import { Captions, Film, Maximize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import type { Video } from '@/lib/catalog';
import { getWatchProgress, savePosition } from '@/lib/local-library';
import { automaticQuality, videoConnection } from '@/lib/video-quality';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { authPage } from '@/lib/auth-navigation';
import { isAdministrator } from '@platform/shared/account-role.js';
import { useTranscript } from '@/lib/use-transcript';
import { useVideoRenditions } from '@/lib/use-video-renditions';
import { WatchPlaybackContext } from '@/lib/watch-playback';
import { VideoArtwork } from './video-artwork';

const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2];
const noQualities = [] as const;

function timestamp(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

type PlaybackPosition = { time: number; playing: boolean; rate: number };

export type TimedCinemaPlayback = CinemaPlayback & { receivedAt: number; updatedAt: number };
type CinemaPlayer = {
  playback: TimedCinemaPlayback;
  isHost: boolean;
  connected: boolean;
  autoStart: boolean;
  onChange: (playback: CinemaPlayback) => void;
  onToggle: (playing: boolean) => void;
  onFullScreenChange: (active: boolean) => void;
  controls: ReactNode;
  overlay: ReactNode;
};

function playbackPosition(player: HTMLVideoElement): CinemaPlayback {
  return { position: player.currentTime, playing: !player.paused && !player.ended, rate: player.playbackRate };
}

function roomPosition(player: HTMLVideoElement, state: TimedCinemaPlayback) {
  const elapsed = state.playing ? Math.max(0, Date.now() - state.receivedAt) / 1000 * state.rate : 0;
  return Math.min(state.position + elapsed, Number.isFinite(player.duration) ? player.duration : Infinity);
}

function resumePosition(player: HTMLVideoElement, id: string, ownerId?: string) {
  const previous = getWatchProgress(id, ownerId);
  if (previous && !previous.completed && previous.position > 0 && previous.position < player.duration) {
    player.currentTime = previous.position;
  }
  return player.currentTime;
}

export function Player({ video, cinema }: { video: Video; cinema?: CinemaPlayer }) {
  const { user } = useAccount();
  const counted = useRef(false);
  function recordClick() {
    if (video.clickCount === undefined || counted.current) return;
    counted.current = true;
    void api(`/videos/${video.id}/click`, { method: 'POST' }).catch(() => {});
  }
  return <VideoPlayer key={video.id + (user?.id ?? ':guest')} video={video} guest={!user} onPlayback={recordClick} cinema={cinema} />;
}

function VideoPlayer({ video, guest, onPlayback, cinema }: { video: Video; guest: boolean; onPlayback: () => void; cinema?: CinemaPlayer }) {
  const { user } = useAccount();
  const captions = useTranscript(video.id, Boolean(video.creatorUid && video.clip),
    Boolean(!cinema && user && (user.uid === video.creatorUid || isAdministrator(user.role))));
  const { result: renditions, delayed } = useVideoRenditions(video.id, Boolean(video.creatorUid && video.clip));
  const availableQualities = renditions?.items ?? video.qualities ?? noQualities;
  const qualities = useMemo(() => guest ? availableQualities.filter((option) => option.height <= 1080) : availableQualities, [guest, availableQualities]);
  const watchPosition = useContext(WatchPlaybackContext);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [enhanced, setEnhanced] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [height, setHeight] = useState(0);
  const [guestSourceDenied, setGuestSourceDenied] = useState(false);
  const [originalHeight, setOriginalHeight] = useState(0);
  const [quality, setQuality] = useState(0);
  const [activeQuality, setActiveQuality] = useState(() => automaticQuality(qualities));
  const qualityRestricted = guest && (height > 1080 || (!activeQuality && guestSourceDenied));
  const [autoCeiling, setAutoCeiling] = useState(Infinity);
  const [switching, setSwitching] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [cinemaFullScreen, setCinemaFullScreen] = useState(false);
  const playerRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (cinema) return;
    const seek = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; ms: number }>).detail;
      const player = playerRef.current;
      if (!player || detail?.id !== video.id || !Number.isFinite(detail.ms) || detail.ms < 0 ||
          !Number.isFinite(player.duration)) return;
      player.currentTime = Math.min(detail.ms / 1000, player.duration);
      setTime(player.currentTime);
    };
    window.addEventListener('soraplay:video-seek', seek);
    return () => window.removeEventListener('soraplay:video-seek', seek);
  }, [video.id, cinema]);
  const fullScreenRef = useRef<HTMLDivElement>(null);
  const lastSaved = useRef(0);
  const lastSync = useRef(0);
  const pending = useRef<PlaybackPosition | null>(null);
  const unavailable = useRef(new Set<number>());
  const bufferTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const seekTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const roomLoaded = useRef(false);
  const manualPlayback = useRef(false);
  const abortSync = useRef(false);
  const source = qualities.find((option) => option.height === activeQuality)?.src ?? video.clip;
  const following = Boolean(cinema && !cinema.isHost);
  const roomPlayback = cinema?.playback;
  const controlsLocked = Boolean(cinema && (!cinema.isHost || !cinema.connected));
  const showPlay = !cinema || cinema.connected;

  const clearBufferTimer = useCallback(() => {
    clearTimeout(bufferTimer.current);
    bufferTimer.current = undefined;
  }, []);

  const changeSource = useCallback((next: number) => {
    const player = playerRef.current;
    if (!player || next === activeQuality) return;
    clearBufferTimer();
    const previous = player.readyState < HTMLMediaElement.HAVE_METADATA ? getWatchProgress(video.id, user?.id) : undefined;
    pending.current ??= {
      time: previous && !previous.completed ? previous.position : player.currentTime,
      playing: !player.paused && !player.ended,
      rate: player.playbackRate,
    };
    setFailed(false);
    setGuestSourceDenied(false);
    setSwitching(true);
    setActiveQuality(next);
  }, [activeQuality, clearBufferTimer, video.id]);

  useEffect(() => {
    setEnhanced(true);
    const player = playerRef.current;
    if (!player || player.readyState < HTMLMediaElement.HAVE_METADATA) return;
    setHeight(player.videoHeight);
    if (cinema && !roomLoaded.current) loadMetadata(player);
    else if (Number.isFinite(player.duration) && !cinema) {
      setDuration(player.duration);
      setTime(resumePosition(player, video.id, user?.id));
    }
  }, [video.id]);

  useEffect(() => () => { clearBufferTimer(); clearTimeout(seekTimer.current); }, [clearBufferTimer]);

  const onFullScreenChange = cinema?.onFullScreenChange;
  useEffect(() => {
    function update() { onFullScreenChange?.(cinemaFullScreen || document.fullscreenElement === fullScreenRef.current); }
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') setCinemaFullScreen(false); }
    update();
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('keydown', escape);
    };
  }, [cinemaFullScreen, onFullScreenChange]);

  useEffect(() => {
    if (quality || switching || !qualities.length) return;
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

  const syncRoom = useCallback((player: HTMLVideoElement, state: TimedCinemaPlayback, force = false) => {
    if (player.readyState < HTMLMediaElement.HAVE_METADATA || pending.current) return;
    const target = roomPosition(player, state);
    if (force || Math.abs(player.currentTime - target) > (state.playing ? 1 : 0.15)) player.currentTime = target;
    player.playbackRate = state.rate;
    if (!state.playing || target >= player.duration) {
      abortSync.current = false;
      player.pause();
    } else if (player.paused && !abortSync.current && !manualPlayback.current) {
      manualPlayback.current = true;
      void player.play().catch((error: DOMException) => {
        if (error.name !== 'AbortError') {
          abortSync.current = true;
          setMessage('点击播放，加入同步观看。');
        }
      }).finally(() => { manualPlayback.current = false; });
    }
  }, []);

  useEffect(() => {
    if (!roomPlayback || !cinema?.connected) return;
    const synchronize = () => { if (playerRef.current) syncRoom(playerRef.current, roomPlayback); };
    synchronize();
    const timer = setInterval(synchronize, 3000);
    return () => clearInterval(timer);
  }, [roomPlayback, cinema?.connected, syncRoom]);

  function storePosition(player: HTMLVideoElement, force = false) {
    if (pending.current || !Number.isFinite(player.duration)) return;
    if (watchPosition) watchPosition.current = { ...playbackPosition(player), position: player.ended ? 0 : player.currentTime };
    if (!force && Math.abs(player.currentTime - lastSaved.current) < 5) return;
    lastSaved.current = player.currentTime;
    if (user && player.currentTime > 0 && (force || Date.now() - lastSync.current > 15000)) {
      lastSync.current = Date.now();
      void api('/videos/' + video.id + '/progress', {
        method: 'POST', body: { positionMs: Math.round(player.currentTime * 1000), expectedViewer: user.id },
      }).catch(() => {});
    }
    savePosition(video.id, player.ended ? 0 : player.currentTime, player.duration, player.ended, user?.id);
  }

  async function togglePlayback() {
    const player = playerRef.current;
    if (!player || pending.current || !showPlay || (guest && player.videoHeight > 1080)) return;
    if (cinema && roomPlayback?.playing && player.paused && !player.ended) {
      setMessage('');
      abortSync.current = false;
      syncRoom(player, roomPlayback, true);
      return;
    }
    if (player.paused) {
      try {
        await player.play();
        setMessage('');
      } catch {
        setMessage('视频暂时无法播放。');
      }
    } else {
      player.pause();
    }
    cinema?.onToggle(!player.paused);
  }

  function changeQuality(next: number) {
    clearBufferTimer();
    setMessage('');
    setQuality(next);
    if (next) {
      unavailable.current.delete(next);
      changeSource(Math.max(0, next));
    } else {
      setAutoCeiling(Infinity);
      changeSource(automaticQuality(qualities.filter((option) => !unavailable.current.has(option.height)), videoConnection()));
    }
  }

  function loadMetadata(player: HTMLVideoElement) {
    const total = Number.isFinite(player.duration) ? player.duration : 0;
    setDuration(total);
    setHeight(player.videoHeight);
    if (!activeQuality) setOriginalHeight(player.videoHeight);
    if (guest && player.videoHeight > 1080) {
      player.pause();
      pending.current = null;
      setSwitching(false);
      return;
    }
    const restore = pending.current;
    if (roomPlayback) {
      const first = !roomLoaded.current;
      roomLoaded.current = true;
      pending.current = null;
      setSwitching(false);
      syncRoom(player, roomPlayback, true);
      setTime(player.currentTime);
      if (first && cinema?.autoStart && !roomPlayback.playing) void togglePlayback();
      return;
    }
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
    if (total) setTime(resumePosition(player, video.id, user?.id));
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
      if (cinemaFullScreen) setCinemaFullScreen(false);
      else if (document.fullscreenElement) await document.exitFullscreen();
      else if (box?.requestFullscreen) await box.requestFullscreen();
      else if (cinema) setCinemaFullScreen(true);
      else if (player?.webkitEnterFullscreen) player.webkitEnterFullscreen();
      else setMessage('当前浏览器无法进入全屏。');
    } catch {
      if (cinema) setCinemaFullScreen(true);
      else setMessage('当前浏览器无法进入全屏。');
    }
  }

  return (
    <>
      <div className={cinemaFullScreen ? 'player-shell cinema-full-screen' : 'player-shell'} ref={fullScreenRef}>
        <div className="player">
          {video.clip ? (
            <>
              <video
                ref={playerRef} controls={!enhanced && !guest} playsInline preload="metadata" poster={video.cover} src={source} aria-label={video.title}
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
                onEnded={(event) => {
                  clearBufferTimer(); setPlaying(false); storePosition(event.currentTarget, true);
                  if (cinema?.isHost) cinema.onChange({ ...playbackPosition(event.currentTarget), position: 0, playing: false });
                }}
                onVolumeChange={(event) => { setVolume(event.currentTarget.volume); setMuted(event.currentTarget.muted); }}
                onClick={enhanced ? () => void togglePlayback() : undefined}
              >
                {captions.src && <track ref={captions.track} kind="captions" label="自动字幕" src={captions.src} />}
              </video>
              {enhanced && showPlay && !qualityRestricted && !playing && !failed && !switching && <button type="button" className="video-play-center" aria-label="播放视频" onClick={() => void togglePlayback()}><Play size={26} fill="currentColor" /></button>}
              {cinema?.overlay}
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
            <input className="player-seek" aria-label="播放进度" type="range" min={0} max={duration || 1} step="any" disabled={!duration || switching || controlsLocked}
              value={Math.min(time, duration)} onChange={(event) => {
                const player = playerRef.current;
                if (!player) return;
                player.currentTime = Number(event.target.value);
                setTime(player.currentTime);
                storePosition(player, true);
                if (cinema?.isHost) {
                  clearTimeout(seekTimer.current);
                  seekTimer.current = setTimeout(() => cinema.onChange(playbackPosition(player)), 150);
                }
              }} />
            <div className="player-control-row">
              <button type="button" className="icon-button" aria-label={playing ? '暂停' : '播放'} disabled={!showPlay || failed || switching || qualityRestricted} onClick={() => void togglePlayback()}>{playing ? <Pause size={19} /> : <Play size={19} />}</button>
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
              <label className="player-rate"><span className="sr-only">播放倍速</span><select value={roomPlayback && following ? roomPlayback.rate : undefined} defaultValue={following ? undefined : 1} disabled={switching || controlsLocked} onChange={(event) => {
                const player = playerRef.current;
                if (player) { player.playbackRate = Number(event.target.value); if (cinema?.isHost) cinema.onChange(playbackPosition(player)); }
              }}>{playbackRates.map((rate) => <option key={rate} value={rate}>{rate}×</option>)}</select></label>
              {qualities.length > 0 ? <label className="player-quality">
                <span className="sr-only">画质</span>
                <select value={quality} onChange={(event) => changeQuality(Number(event.target.value))} disabled={switching} aria-busy={switching}>
                  <option value={0}>自动{!quality && activeQuality > 0 ? `（${activeQuality}p）` : ''}</option>
                  {qualities.map((option) => <option key={option.height} value={option.height}>{option.height}p</option>)}
                  {(!guest || (!guestSourceDenied && originalHeight > 0 && originalHeight <= 1080)) && <option value={-1}>原画{originalHeight ? ' ' + originalHeight + 'p' : ''}</option>}
                </select>
              </label> : height > 0 && <span className="player-definition" title="此视频提供原画">原画 {height}p</span>}
              {captions.src && <button type="button" className="icon-button" aria-label="自动字幕" aria-pressed={captions.show}
                title={captions.show ? '关闭字幕' : '显示字幕'} onClick={captions.toggle}><Captions size={19} /></button>}
              {cinema?.controls}
              <button type="button" className="icon-button" aria-label="切换全屏" onClick={() => void fullScreen()}><Maximize size={18} /></button>
            </div>
          </div>
        )}
      </div>
      {failed && !qualityRestricted && video.clip && <p role="alert" className="media-error">视频加载失败。 {video.openSource
        ? <a className="text-link" href={video.openSource.source} target="_blank" rel="noreferrer">查看原始片源</a>
        : video.clip.startsWith('/') ? <a className="text-link" href={video.clip}>打开原始媒体</a> : <Link className="text-link" href="/watch/spring-beyond">打开本地样片</Link>}</p>}
      {captions.canStart && <button className="text-link" type="button" disabled={captions.pending} onClick={captions.start}>
        {captions.pending ? '正在提交…' : '生成字幕'}</button>}
      {captions.message && !cinema && <p className="form-status" role="status">{captions.message}</p>}
      {message && <p className="form-status" role="status">{message}</p>}
      {renditions?.processing && <p className="form-status" role="status">正在准备更多画质，转换完成后可切换。</p>}
      {delayed && !qualities.length && <p className="form-status" role="status">暂时无法加载画质选项。</p>}
      {qualityRestricted && <p className="form-status" role="status">游客最高可观看 1080p。 <Link className="text-link" href={authPage('/login', `/watch/${video.id}`)}>登录后观看原画</Link></p>}
    </>
  );
}
