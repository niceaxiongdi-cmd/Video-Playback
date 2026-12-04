'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Film, Maximize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import type { Video } from '@/lib/catalog';
import { getWatchProgress, savePosition } from '@/lib/local-library';
import { VideoArtwork } from './video-artwork';

const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2];

function timestamp(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

export function Player({ video }: { video: Video }) {
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [enhanced, setEnhanced] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [height, setHeight] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const playerRef = useRef<HTMLVideoElement>(null);
  const fullScreenRef = useRef<HTMLDivElement>(null);
  const lastSaved = useRef(0);

  useEffect(() => setEnhanced(true), []);

  function storePosition(player: HTMLVideoElement, force = false) {
    if (!Number.isFinite(player.duration)) return;
    if (!force && Math.abs(player.currentTime - lastSaved.current) < 5) return;
    lastSaved.current = player.currentTime;
    savePosition(video.id, player.ended ? 0 : player.currentTime, player.duration, player.ended);
  }

  async function togglePlayback() {
    const player = playerRef.current;
    if (!player) return;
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
                ref={playerRef} controls={!enhanced} playsInline preload="metadata" poster={video.clipPoster ?? video.cover} src={video.clip} aria-label={video.title}
                onError={() => { setFailed(true); setPlaying(false); }}
                onLoadedMetadata={(event) => {
                  const player = event.currentTarget;
                  const total = Number.isFinite(player.duration) ? player.duration : 0;
                  const previous = getWatchProgress(video.id);
                  setDuration(total);
                  setHeight(player.videoHeight);
                  if (previous && !previous.completed && previous.position > 0 && previous.position < total - Math.min(2, total / 10)) {
                    player.currentTime = previous.position;
                    setTime(previous.position);
                  }
                }}
                onPlay={(event) => { setPlaying(true); storePosition(event.currentTarget, true); }}
                onTimeUpdate={(event) => { setTime(event.currentTarget.currentTime); storePosition(event.currentTarget); }}
                onPause={(event) => { setPlaying(false); storePosition(event.currentTarget, true); }}
                onEnded={(event) => { setPlaying(false); storePosition(event.currentTarget, true); }}
                onVolumeChange={(event) => { setVolume(event.currentTarget.volume); setMuted(event.currentTarget.muted); }}
                onClick={enhanced ? () => void togglePlayback() : undefined}
              />
              {time === 0 && !playing && !failed && video.tile !== undefined && <div className="player-art"><VideoArtwork video={video} eager /></div>}
              {enhanced && !playing && !failed && <button type="button" className="video-play-center" aria-label="播放视频" onClick={() => void togglePlayback()}><Play size={26} fill="currentColor" /></button>}
            </>
          ) : (
            <>
              <VideoArtwork video={video} eager />
              <div className="player-overlay">
                <Film size={28} /><b>这部作品暂无可播放视频</b>
                <Link className="button button-primary" href={`/video/${video.id}`}>查看作品详情</Link>
              </div>
            </>
          )}
        </div>
        {enhanced && video.clip && (
          <div className="player-controls">
            <input className="player-seek" aria-label="播放进度" type="range" min={0} max={duration || 1} step="any" disabled={!duration}
              value={Math.min(time, duration)} onChange={(event) => {
                const player = playerRef.current;
                if (!player) return;
                player.currentTime = Number(event.target.value);
                setTime(player.currentTime);
              }} />
            <div className="player-control-row">
              <button type="button" className="icon-button" aria-label={playing ? '暂停' : '播放'} disabled={failed} onClick={() => void togglePlayback()}>{playing ? <Pause size={19} /> : <Play size={19} />}</button>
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
              <span className="player-time">{timestamp(time)} / {timestamp(duration)}</span>
              <label className="player-rate"><span className="sr-only">播放倍速</span><select defaultValue={1} onChange={(event) => {
                if (playerRef.current) playerRef.current.playbackRate = Number(event.target.value);
              }}>{playbackRates.map((rate) => <option key={rate} value={rate}>{rate}×</option>)}</select></label>
              {height > 0 && <span className="player-definition" title="原始分辨率">原画 {height}p</span>}
              <button type="button" className="icon-button" aria-label="切换全屏" onClick={() => void fullScreen()}><Maximize size={18} /></button>
            </div>
          </div>
        )}
      </div>
      {failed && video.clip && <p role="alert" className="media-error">视频加载失败。 {video.clip.startsWith('/') ? <a className="text-link" href={video.clip}>打开原始媒体</a> : <Link className="text-link" href="/watch/polar-night">打开本地样片</Link>}</p>}
      {message && <p className="form-status" role="status">{message}</p>}
    </>
  );
}
