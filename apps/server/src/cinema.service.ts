import { BadRequestException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import type { Account, CinemaChat, CinemaEvent, CinemaParticipant, CinemaPlayback, CinemaRoom, CinemaSignal } from '@platform/shared';
import { builtInVideoIds } from '@platform/shared/built-in-video-ids.js';
import { openFilms } from '@platform/shared/open-films.js';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { AuthCodeService } from './auth-code.service.js';
import { AuthService } from './auth.service.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import type { Socket } from './message-socket.js';

export const cinemaId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const lifetime = 24 * 60 * 60;
const historyLimit = 80;
const channel = 'soraplay:cinema-events';
const playableSamples = new Set([
  builtInVideoIds.springBeyond,
  ...openFilms.map(({ id }) => id),
]);
type Client = { id: string; roomId: string; viewer: Account; request: IncomingMessage; lastPong: number };
type LiveEvent = Extract<CinemaEvent, { type: 'chat' | 'playback' | 'members' | 'voice-signal' }>;
const key = (id: string) => 'soraplay:cinema:' + id;
const presenceKeys = (id: string) => [key(id), key(id) + ':presence', key(id) + ':members', key(id) + ':chat'];

const updatePresence = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
local now = tonumber(redis.call('TIME')[1])
local departed = {}
local function remove(id)
  local item = redis.call('HGET', KEYS[3], id)
  if not item then return end
  local participant = cjson.decode(item)
  departed[participant.userId] = participant
  redis.call('HDEL', KEYS[3], id)
end
for _, id in ipairs(redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', now)) do
  remove(id)
end
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now)
local action, id = ARGV[1], ARGV[2]
local previous = redis.call('HGET', KEYS[3], id)
local accepted, arrival = 1, nil
if action == 'join' then
  if redis.call('ZCARD', KEYS[2]) >= 64 then return 0 end
  local participant = cjson.decode(ARGV[3])
  arrival = participant
  for _, item in ipairs(redis.call('HVALS', KEYS[3])) do
    if cjson.decode(item).userId == participant.userId then arrival = nil break end
  end
  if departed[participant.userId] then arrival = nil end
  redis.call('HSET', KEYS[3], id, ARGV[3])
  redis.call('ZADD', KEYS[2], now + 45, id)
  for i = 2, 3 do redis.call('EXPIRE', KEYS[i], 60) end
elseif action == 'leave' then
  remove(id)
  redis.call('ZREM', KEYS[2], id)
elseif action == 'voice-state' and previous then
  local participant = cjson.decode(previous)
  local state = cjson.decode(ARGV[3])
  participant.voice = state.voice
  participant.microphone = state.voice and state.microphone
  redis.call('HSET', KEYS[3], id, cjson.encode(participant))
elseif action == 'heartbeat' and previous then
  redis.call('ZADD', KEYS[2], now + 45, id)
  for i = 2, 3 do redis.call('EXPIRE', KEYS[i], 60) end
elseif action ~= 'snapshot' then
  accepted = 0
end
if action ~= 'heartbeat' or next(departed) then
  local participants = {}
  for _, item in ipairs(redis.call('HVALS', KEYS[3])) do
    local participant = cjson.decode(item)
    participants[#participants + 1] = participant
    departed[participant.userId] = nil
  end
  redis.call('PUBLISH', ARGV[4], cjson.encode({roomId = ARGV[5], event = {type = 'members', participants = participants}}))
  local function announce(kind, participant)
    local message = {id = ARGV[6] .. ':' .. participant.userId, kind = kind, userId = participant.userId,
      name = participant.displayName, text = ''}
    redis.call('RPUSH', KEYS[4], cjson.encode(message))
    redis.call('LTRIM', KEYS[4], -tonumber(ARGV[7]), -1)
    redis.call('EXPIRE', KEYS[4], tonumber(ARGV[8]))
    redis.call('PUBLISH', ARGV[4], cjson.encode({roomId = ARGV[5], event = {type = 'chat', message = message}}))
  end
  for _, participant in pairs(departed) do announce('leave', participant) end
  if arrival then announce('join', arrival) end
end
return accepted
`;

function voiceSignal(value: unknown): CinemaSignal {
  const signal = value as { description?: Record<string, unknown>; candidate?: Record<string, unknown> } | null;
  const description = signal?.description;
  if ((description?.type === 'offer' || description?.type === 'answer') && typeof description.sdp === 'string' && description.sdp.length <= 13_000) {
    return { description: { type: description.type, sdp: description.sdp } };
  }
  const candidate = signal?.candidate;
  if (candidate && typeof candidate.candidate === 'string' && candidate.candidate.length <= 2048 &&
      (candidate.sdpMid === null || typeof candidate.sdpMid === 'string' && candidate.sdpMid.length <= 32) &&
      (candidate.sdpMLineIndex === null || Number.isInteger(candidate.sdpMLineIndex) && Number(candidate.sdpMLineIndex) >= 0 && Number(candidate.sdpMLineIndex) <= 8)) {
    const fragment = candidate.usernameFragment;
    return { candidate: { candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex as number | null,
      usernameFragment: typeof fragment === 'string' && fragment.length <= 256 ? fragment : null } };
  }
  throw new BadRequestException('语音连接数据无效。');
}

function iceServers(): Extract<CinemaEvent, { type: 'ready' }>['iceServers'] {
  const stun = process.env.CINEMA_STUN_URL ?? 'stun:stun.l.google.com:19302';
  const turn = process.env.CINEMA_TURN_URL;
  const username = process.env.CINEMA_TURN_USERNAME;
  const credential = process.env.CINEMA_TURN_CREDENTIAL;
  return [
    ...(stun?.startsWith('stun:') ? [{ urls: stun }] : []),
    ...(turn && /^turns?:/.test(turn) && username && credential ? [{ urls: turn, username, credential }] : []),
  ];
}

// Anchor play/pause to the latest server position even when viewers click concurrently.
const updatePlayback = `
local raw = redis.call('GET', KEYS[1])
if not raw then return false end
local room = cjson.decode(raw)
local previous = room.playback
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
local state
if ARGV[1] == 'toggle' then
  local playing = ARGV[2] == 'true'
  if playing == previous.playing then return 1 end
  local elapsed = previous.playing and math.max(0, now - previous.updatedAt) * previous.rate / 1000 or 0
  state = {position = math.min(86400, previous.position + elapsed), playing = playing, rate = previous.rate}
else
  state = cjson.decode(ARGV[2])
end
state.updatedAt = math.max(now, previous.updatedAt + 1)
room.playback = state
redis.call('SET', KEYS[1], cjson.encode(room), 'KEEPTTL')
redis.call('PUBLISH', ARGV[3], cjson.encode({roomId = room.id, event = {type = 'playback', playback = state, serverTime = now}}))
return 1
`;

function playback(input: unknown): CinemaPlayback {
  const value = input as Partial<CinemaPlayback> | null;
  if (typeof value?.position !== 'number' || !Number.isFinite(value.position) || value.position < 0 || value.position > 86_400 ||
      typeof value.playing !== 'boolean' || typeof value.rate !== 'number' || ![0.5, 0.75, 1, 1.25, 1.5, 2].includes(value.rate)) {
    throw new BadRequestException('播放状态无效。');
  }
  return { position: value.position, playing: value.playing, rate: value.rate };
}

@Injectable()
export class CinemaService implements OnModuleDestroy {
  private readonly logger = new Logger(CinemaService.name);
  private readonly clients = new Map<Socket, Client>();
  private readonly subscriber: ReturnType<InfrastructureService['redis']['duplicate']>;
  private heartbeat?: NodeJS.Timeout;

  constructor(private readonly infrastructure: InfrastructureService, private readonly auth: AuthService, private readonly codes: AuthCodeService) {
    this.subscriber = this.redis.duplicate({ autoResubscribe: false });
  }

  private get redis() { return this.infrastructure.redis; }

  attach() {
    this.subscriber.on('error', () => this.logger.debug('Cinema relay connection is unavailable.'));
    this.subscriber.on('ready', () => {
      void this.subscriber.subscribe(channel).catch(() => this.logger.warn('Could not subscribe to cinema events.'));
    });
    this.subscriber.on('message', (topic, data) => {
      if (topic !== channel) return;
      try {
        const { roomId, event, target } = JSON.parse(data) as { roomId: string; event: LiveEvent; target?: string };
        if (event.type === 'members' && !Array.isArray(event.participants)) event.participants = [];
        for (const [socket, client] of this.clients) {
          if (client.roomId === roomId && (!target || client.id === target)) this.send(socket, event);
        }
      } catch { this.logger.warn('Invalid cinema relay event.'); }
    });
    void this.subscriber.connect().catch(() => this.logger.debug('Waiting to reconnect to the cinema relay.'));
    this.heartbeat = setInterval(() => void this.checkPresence(), 15_000);
    this.heartbeat.unref();
  }

  private presence(roomId: string, action: string, id = '', value = '') {
    const keys = presenceKeys(roomId);
    return this.redis.eval(updatePresence, keys.length, ...keys, action, id, value, channel, roomId, randomUUID(), historyLimit, lifetime);
  }

  private async checkPresence() {
    const rooms = new Set<string>();
    await Promise.all([...this.clients].map(async ([socket, client]) => {
      rooms.add(client.roomId);
      try {
        if (socket.readyState !== 1) return;
        if (Date.now() - client.lastPong > 30_000) { socket.terminate(); return; }
        socket.ping();
        if ((await this.auth.current(client.request))?.id !== client.viewer.id) socket.close(4401);
        else if (!await this.presence(client.roomId, 'heartbeat', client.id)) {
          socket.close(await this.redis.exists(key(client.roomId)) ? 1011 : 4404);
        }
      } catch { socket.close(1011); }
    }));
    await Promise.allSettled([...rooms].map((roomId) => this.presence(roomId, 'snapshot')));
  }

  async create(viewer: Account, body: Record<string, unknown>) {
    const { videoId } = body;
    if (typeof videoId !== 'string') throw new BadRequestException('请选择要放映的视频。');
    const playable = playableSamples.has(videoId) || (cinemaId.test(videoId) && await this.infrastructure.database.video.findFirst({
      where: { id: videoId, status: 'PUBLISHED', deletedAt: null, files: { some: { kind: 'SOURCE' } } },
      select: { id: true },
    }));
    if (!playable) throw new NotFoundException('该视频暂时无法放映。');
    await this.codes.limit('cinema-create', viewer.id, 12);
    const state = playback(body.playback);
    const room: CinemaRoom = {
      id: randomUUID(), videoId, ownerId: viewer.id, playback: { ...state, playing: false, updatedAt: Date.now() },
    };
    await this.redis.set(key(room.id), JSON.stringify(room), 'EX', lifetime);
    return { id: room.id, videoId: room.videoId };
  }

  async room(id: string): Promise<CinemaRoom | null> {
    if (!cinemaId.test(id)) return null;
    const data = await this.redis.get(key(id));
    return data ? JSON.parse(data) as CinemaRoom : null;
  }

  async connected(socket: Socket, request: IncomingMessage, viewer: Account, room: CinemaRoom) {
    const { id: roomId } = room;
    const client: Client = { id: randomUUID(), roomId, viewer, request, lastPong: Date.now() };
    this.clients.set(socket, client);
    socket.once('close', () => {
      this.clients.delete(socket);
      void this.presence(roomId, 'leave', client.id).catch(() => {});
    });
    socket.once('error', () => socket.terminate());
    socket.on('pong', () => { client.lastPong = Date.now(); });
    let pending = 0;
    let queue = Promise.resolve();
    socket.on('message', (data, binary) => {
      if (binary) { socket.close(1003); return; }
      if (pending >= 64) { socket.close(1008); return; }
      pending++;
      queue = queue.then(async () => {
        if (socket.readyState === 1) await this.receive(socket, client, data);
      }).finally(() => { pending--; });
    });
    try {
      const [snapshot, history] = await Promise.all([
        this.room(roomId), this.redis.lrange(key(roomId) + ':chat', -historyLimit, -1),
      ]);
      if (!snapshot) { socket.close(4404); return; }
      if (socket.readyState !== 1) return;
      const participant: CinemaParticipant = { connectionId: client.id, userId: viewer.id, displayName: viewer.displayName,
        avatarUrl: viewer.avatarUrl, voice: false, microphone: false };
      if (!await this.presence(roomId, 'join', client.id, JSON.stringify(participant))) { socket.close(4410); return; }
      if (socket.readyState !== 1) { await this.presence(roomId, 'leave', client.id); return; }
      this.send(socket, { type: 'ready', room: snapshot, history: history.map((line) => JSON.parse(line) as CinemaChat),
        serverTime: Date.now(), connectionId: client.id, iceServers: iceServers() });
    } catch { socket.close(1011); }
  }

  private async relayVoice(client: Client, target: unknown, value: unknown) {
    if (typeof target !== 'string' || !cinemaId.test(target) || target === client.id) return;
    const signal = voiceSignal(value);
    const [, , membersKey] = presenceKeys(client.roomId);
    const members = await this.redis.hmget(membersKey, client.id, target);
    if (!members.every((member) => member && (JSON.parse(member) as CinemaParticipant).voice)) return;
    if ((JSON.parse(members[1]!) as CinemaParticipant).userId === client.viewer.id) return;
    const event: LiveEvent = { type: 'voice-signal', from: client.id, signal };
    await this.redis.publish(channel, JSON.stringify({ roomId: client.roomId, target, event }));
  }

  private send(socket: Socket, event: CinemaEvent) {
    if (socket.readyState !== 1) return;
    if (socket.bufferedAmount > 256 * 1024) { socket.terminate(); return; }
    socket.send(JSON.stringify(event));
  }

  private async chat(roomId: string, viewer: Account, text: string) {
    const message: CinemaChat = { id: randomUUID(), kind: 'chat', userId: viewer.id, name: viewer.displayName, text };
    const historyKey = key(roomId) + ':chat';
    const event: LiveEvent = { type: 'chat', message };
    const result = await this.redis.multi()
      .rpush(historyKey, JSON.stringify(message)).ltrim(historyKey, -historyLimit, -1).expire(historyKey, lifetime)
      .publish(channel, JSON.stringify({ roomId, event })).exec();
    if (!result || result.some(([error]) => error)) throw new Error('Could not relay cinema chat.');
  }

  private async receive(socket: Socket, client: Client, data: Buffer) {
    const { roomId, request } = client;
    try {
      const viewer = await this.auth.current(request);
      if (!viewer || viewer.id !== client.viewer.id) { socket.close(4401); return; }
      const current = await this.room(roomId);
      if (!current) { socket.close(4404); return; }
      const input = JSON.parse(data.toString()) as Record<string, unknown> | null;
      if (input?.type === 'chat') {
        const text = typeof input.text === 'string' ? input.text.trim() : '';
        if (!text || text.length > 280 || text.includes('\0')) throw new BadRequestException('聊天内容须为 1 到 280 个字符。');
        await this.codes.limit('cinema-chat', viewer.id, 40);
        await this.chat(roomId, viewer, text);
      } else if (input?.type === 'playback' || input?.type === 'set-playing') {
        const isToggle = input.type === 'set-playing';
        if (isToggle && typeof input.playing !== 'boolean') throw new BadRequestException('播放状态无效。');
        if (!isToggle && current.ownerId !== viewer.id) throw new ForbiddenException('仅房主可以调整进度和倍速。');
        await this.codes.limit('cinema-playback', viewer.id, 180);
        const value = isToggle ? String(input.playing) : JSON.stringify(playback(input.playback));
        if (!await this.redis.eval(updatePlayback, 1, key(roomId), isToggle ? 'toggle' : 'seek', value, channel)) socket.close(4404);
      } else if ((input?.type === 'voice-state' && typeof input.voice === 'boolean' && typeof input.microphone === 'boolean') ||
          (input?.type === 'microphone' && typeof input.enabled === 'boolean')) {
        const voice = input.type === 'voice-state' ? input.voice : input.enabled;
        const microphone = input.type === 'voice-state' ? input.microphone : input.enabled;
        await this.codes.limit('cinema-microphone', client.id, 60);
        await this.presence(roomId, 'voice-state', client.id, JSON.stringify({ voice, microphone }));
      } else if (input?.type === 'voice-signal') {
        await this.codes.limit('cinema-voice-signal', client.id, 2400);
        await this.relayVoice(client, input.target, input.signal);
      } else throw new BadRequestException('影院消息格式无效。');
    } catch (error) {
      this.send(socket, { type: 'error', message: error instanceof HttpException ? error.message : '影院操作失败，请稍后重试。' });
    }
  }

  onModuleDestroy() {
    clearInterval(this.heartbeat);
    this.subscriber.disconnect();
    for (const socket of this.clients.keys()) socket.terminate();
  }
}
