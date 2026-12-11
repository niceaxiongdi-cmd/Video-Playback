'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MessageSquare, Mic, MicOff, Send } from 'lucide-react';
import type { CinemaChat, CinemaEvent, CinemaParticipant, CinemaPlayback, CinemaRoom } from '@platform/shared';
import { useAccount } from '@/lib/account';
import { api, ApiError } from '@/lib/api';
import type { Video } from '@/lib/catalog';
import { CinemaVoice } from '@/lib/cinema-voice';
import { Player, type TimedCinemaPlayback } from './player';
import { CinemaInvite } from './cinema-invite';
import { CinemaMembers } from './cinema-members';

function mergeChat(previous: CinemaChat[], incoming: CinemaChat[]) {
  return [...new Map([...previous, ...incoming].map((message) => [message.id, message])).values()].slice(-80);
}

function timedPlayback(state: CinemaRoom['playback'], serverTime: number): TimedCinemaPlayback {
  return { ...state, receivedAt: Date.now() - Math.max(0, serverTime - state.updatedAt) };
}

export function Cinema({ video, roomId, autoStart }: { video: Video; roomId: string; autoStart: boolean }) {
  const { user } = useAccount();
  const [room, setRoom] = useState<CinemaRoom>();
  const [connected, setConnected] = useState(false);
  const [playback, setPlayback] = useState<TimedCinemaPlayback>();
  const [chat, setChat] = useState<CinemaChat[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [danmaku, setDanmaku] = useState(true);
  const [fullScreen, setFullScreen] = useState(false);
  const [comments, setComments] = useState<(CinemaChat & { lane: number })[]>([]);
  const connection = useRef<WebSocket>(null);
  const [participants, setParticipants] = useState<CinemaParticipant[]>([]);
  const [voiceMode, setVoiceMode] = useState(false);
  const [microphone, setMicrophone] = useState<'off' | 'starting' | 'on'>('off');
  const [voiceMessage, setVoiceMessage] = useState('');
  const microphoneAttempt = useRef(0);
  const [voice] = useState(() => new CinemaVoice((message) => {
    const socket = connection.current;
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  }, setVoiceMessage, () => setMicrophone('off')));
  const log = useRef<HTMLUListElement>(null);
  const lane = useRef(0);
  const scrollToLatest = useRef(true);
  const showDanmaku = useRef(false);
  const viewerId = user?.id;
  const isHost = Boolean(room && room.ownerId === viewerId);

  useEffect(() => { showDanmaku.current = fullScreen && danmaku; }, [fullScreen, danmaku]);
  useEffect(() => {
    if (scrollToLatest.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [chat]);

  useEffect(() => {
    if (!viewerId) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    let wait = 750;

    function retryConnection() {
      if (controller.signal.aborted) return;
      retry = setTimeout(() => void connect(), wait);
      wait = Math.min(wait * 2, 10_000);
    }

    async function connect() {
      try {
        const target = await api<CinemaRoom>('/cinema/rooms/' + roomId, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (target.videoId !== video.id) { setError('邀请链接与当前视频不匹配。'); return; }
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && (cause.status === 404 || cause.status === 401)) {
          setError(cause.message);
          return;
        }
        setError('暂时无法进入影院，正在重试。');
        retryConnection();
        return;
      }
      const url = new URL('/api/cinema/socket', window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      url.searchParams.set('room', roomId);
      const socket = new WebSocket(url);
      connection.current = socket;

      socket.onmessage = ({ data }) => {
        if (controller.signal.aborted || typeof data !== 'string') return;
        let event: CinemaEvent;
        try { event = JSON.parse(data) as CinemaEvent; } catch { return; }

        if (event.type === 'ready') {
          if (event.room.videoId !== video.id) { setError('邀请链接与当前视频不匹配。'); socket.close(4404); return; }
          setRoom(event.room);
          voice.ready(event.connectionId, event.iceServers);
          setConnected(true);
          setError('');
          wait = 750;
          setPlayback((last) => !last || event.room.playback.updatedAt >= last.updatedAt
            ? timedPlayback(event.room.playback, event.serverTime) : last);
          setChat((current) => mergeChat(event.history, current));
        } else if (event.type === 'playback') {
          setPlayback((last) => !last || event.playback.updatedAt >= last.updatedAt
            ? timedPlayback(event.playback, event.serverTime) : last);
        } else if (event.type === 'chat') {
          const { message } = event;
          setChat((current) => mergeChat(current, [message]));
          if (message.kind === 'chat' && message.userId !== viewerId && showDanmaku.current) {
            const item = { ...message, lane: lane.current++ % 6 };
            setComments((current) => [...current.slice(-9), item]);
          }
        } else if (event.type === 'members') {
          setParticipants(event.participants);
          voice.members(event.participants);
        } else if (event.type === 'voice-signal') voice.signal(event.from, event.signal);
        else if (event.type === 'error') setError(event.message);
      };
      socket.onclose = ({ code }) => {
        if (controller.signal.aborted) return;
        microphoneAttempt.current++;
        voice.disconnect();
        setVoiceMode(false);
        setMicrophone('off');
        setVoiceMessage('');
        setParticipants([]);
        setConnected(false);
        if (code === 4404) { setError('影院链接已失效。'); return; }
        if (code === 4410) { setError('影院人数已满。'); return; }
        retryConnection();
      };
    }

    void connect();
    return () => {
      controller.abort();
      clearTimeout(retry);
      microphoneAttempt.current++;
      voice.disconnect();
      connection.current?.close();
      connection.current = null;
    };
  }, [roomId, viewerId, video.id, voice]);

  function switchChatMode() {
    setVoiceMessage('');
    if (voiceMode) {
      microphoneAttempt.current++;
      voice.leave();
      setVoiceMode(false);
      setMicrophone('off');
      return;
    }
    try {
      voice.join();
      setVoiceMode(true);
    } catch (cause) {
      setVoiceMessage(cause instanceof Error ? cause.message : '暂时无法进入语音聊天。');
    }
  }

  async function toggleMicrophone() {
    const attempt = ++microphoneAttempt.current;
    if (voiceMessage && !voiceMessage.includes('播放语音')) setVoiceMessage('');
    if (microphone !== 'off') {
      voice.disableMicrophone();
      setMicrophone('off');
      return;
    }
    setMicrophone('starting');
    try {
      const enabled = await voice.enableMicrophone();
      if (attempt === microphoneAttempt.current) setMicrophone(enabled ? 'on' : 'off');
    } catch (cause) {
      if (attempt !== microphoneAttempt.current) return;
      setMicrophone('off');
      setVoiceMessage(cause instanceof DOMException ? '无法访问麦克风。请确认已连接麦克风并允许浏览器使用。'
        : cause instanceof Error ? cause.message : '暂时无法开启麦克风。');
    }
  }

  function send(message: object) {
    const socket = connection.current;
    if (!connected || socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setError('');
    if (send({ type: 'chat', text })) setDraft('');
    else setError('影院连接正在恢复，请稍后再试。');
  }

  function changePlayback(value: CinemaPlayback) {
    if (isHost && !send({ type: 'playback', playback: value })) setError('影院连接暂时断开，无法同步播放。');
  }

  const modeLabel = voiceMode ? '切换到文字聊天' : '切换到语音聊天';
  const microphoneLabel = microphone === 'on' ? '关闭麦克风' : microphone === 'starting' ? '取消开启麦克风' : '开启麦克风';

  return <>
    <div className="cinema-layout">
      <div className="cinema-main">
        {room && playback ? <Player video={video} cinema={{
          playback, isHost, connected, autoStart: autoStart && isHost,
          onChange: changePlayback,
          onToggle: (playing) => {
            if (!send({ type: 'set-playing', playing })) setError('影院连接暂时断开，无法同步播放。');
          },
          onFullScreenChange: setFullScreen,
          controls: <button className="cinema-danmaku-toggle" type="button" aria-pressed={danmaku}
            aria-label="全屏弹幕" onClick={() => { setDanmaku(!danmaku); setComments([]); }}>弹幕 {danmaku ? '开' : '关'}</button>,
          overlay: fullScreen && danmaku && <div className="cinema-danmaku" aria-hidden="true">
            {comments.map((item) => <div key={item.id} style={{ top: (8 + item.lane * 10) + '%' }}
              onAnimationEnd={() => setComments((current) => current.filter((entry) => entry.id !== item.id))}>
              <span>{item.name} {item.text}</span>
            </div>)}
          </div>,
        }} /> : <div className="cinema-loading" role="status">{error || '正在进入影院…'}</div>}
        {room && !connected && <p className="cinema-status" role="status">正在重新连接影院…</p>}
      </div>
      <aside className="cinema-chat" aria-label="影院聊天">
        <div className="cinema-chat-heading">
          <h2><MessageSquare size={18} aria-hidden="true" /> 聊天</h2>
          <div className="cinema-chat-actions">
            <CinemaMembers participants={participants} viewerId={viewerId} connected={connected} voice={voice} />
            <CinemaInvite roomId={roomId} disabled={!room} />
          </div>
        </div>
        <ul ref={log} className="cinema-chat-log" role="log" aria-label="聊天记录" onScroll={(event) => {
          const box = event.currentTarget;
          scrollToLatest.current = box.scrollHeight - box.scrollTop - box.clientHeight < 36;
        }}>
          {!chat.length && <li className="cinema-join">还没有聊天消息。</li>}
          {chat.map((item) => item.kind === 'chat'
            ? <li className="cinema-line" key={item.id}><strong>{item.name}</strong><p>{item.text}</p></li>
            : <li className="cinema-join" key={item.id}>{item.name} {item.kind === 'leave' ? '已退出影院' : '加入了影院'}</li>)}
        </ul>
        {voiceMessage && <div className="cinema-voice-feedback" role="status">{voiceMessage}{voiceMessage.includes('播放语音') &&
          <button type="button" className="text-link" onClick={() => void voice.playAudio()}>播放语音</button>}</div>}
        <form className="cinema-chat-form" onSubmit={submit}>
          <button className="button button-subtle cinema-mode-toggle" type="button" disabled={!connected}
            onClick={switchChatMode} title={modeLabel} aria-label={modeLabel}>
            {voiceMode ? <span aria-hidden="true">文</span> : <Mic size={18} aria-hidden="true" />}
          </button>
          {!voiceMode ? <>
            <label className="sr-only" htmlFor="cinema-message">聊天消息</label>
            <input id="cinema-message" maxLength={280} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="聊聊正在看的剧情" />
            <button className="button button-primary" type="submit" disabled={!connected || !draft.trim()} aria-label="发送消息"><Send size={17} /></button>
          </> : <>
            <button className="button button-subtle cinema-mic-toggle" type="button" disabled={!connected}
              aria-label={microphoneLabel} title={microphoneLabel} data-active={microphone === 'on'} onClick={() => void toggleMicrophone()}>
              {microphone === 'on' ? <Mic size={18} aria-hidden="true" /> : <MicOff size={18} aria-hidden="true" />}
            </button>
            <span className="cinema-voice-mode" role="status">
              {microphone === 'starting' ? '等待麦克风授权…' : microphone === 'on' ? '麦克风已开启' : '麦克风已关闭'}
            </span>
          </>}
        </form>
      </aside>
    </div>
    {error && room && <p role="alert" className="form-status">{error}</p>}
  </>;
}
