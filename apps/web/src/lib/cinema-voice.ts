'use client';

import type { CinemaParticipant, CinemaSignal } from '@platform/shared';

type Peer = {
  connection: RTCPeerConnection;
  sender?: RTCRtpSender;
  audio: HTMLAudioElement;
  userId: string;
  remoteCandidates: RTCIceCandidateInit[];
  localCandidates: Extract<CinemaSignal, { candidate: unknown }>['candidate'][];
  descriptionSent: boolean;
  queue: Promise<void>;
};

export class CinemaVoice {
  private peers = new Map<string, Peer>();
  private participants: CinemaParticipant[] = [];
  private connectionId?: string;
  private iceServers: RTCIceServer[] = [];
  private joined = false;
  private microphone?: { input: MediaStream; track: MediaStreamTrack; context: AudioContext; gain: GainNode };
  private pendingContext?: AudioContext;
  private generation = 0;
  private inputVolume = 100;
  private outputVolume = 100;
  private memberVolumes = new Map<string, number>();

  constructor(private readonly send: (message: object) => boolean, private readonly report: (message: string) => void,
    private readonly onMicrophoneEnded: () => void) {}

  ready(id: string, iceServers: RTCIceServer[]) {
    this.connectionId = id;
    this.iceServers = iceServers;
    this.syncPeers();
  }

  members(participants: CinemaParticipant[]) {
    this.participants = participants;
    this.syncPeers();
  }

  join() {
    if (!window.RTCPeerConnection) throw new Error('当前浏览器不支持影院语音。');
    if (!this.connectionId || !this.send({ type: 'voice-state', voice: true, microphone: false })) {
      throw new Error('影院连接尚未就绪。');
    }
    this.joined = true;
  }

  async enableMicrophone() {
    const generation = ++this.generation;
    if (!this.joined) throw new Error('请先进入语音聊天。');
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      throw new Error('开启麦克风需使用支持录音的浏览器，并通过 HTTPS 或本机地址访问。');
    }
    const context = new AudioContext();
    this.pendingContext = context;
    const resume = context.resume().then(() => true, () => false);
    let input: MediaStream | undefined;
    let track: MediaStreamTrack | undefined;
    try {
      input = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      const resumed = await resume;
      if (generation !== this.generation) return false;
      if (!resumed || context.state !== 'running') throw new Error('浏览器暂时无法启动麦克风。');
      const gain = context.createGain();
      gain.gain.value = this.inputVolume / 100;
      const destination = context.createMediaStreamDestination();
      context.createMediaStreamSource(input).connect(gain).connect(destination);
      [track] = destination.stream.getAudioTracks();
      if (!this.send({ type: 'voice-state', voice: true, microphone: true })) throw new Error('影院连接已断开，请重新开启麦克风。');
      this.microphone = { input, track, context, gain };
      this.updateMicrophone();
      for (const source of input.getAudioTracks()) source.addEventListener('ended', () => {
        if (generation !== this.generation) return;
        this.disableMicrophone();
        this.onMicrophoneEnded();
        this.report('麦克风已断开，仍可收听影院语音。');
      }, { once: true });
      return true;
    } finally {
      if (this.pendingContext === context) this.pendingContext = undefined;
      if (this.microphone?.context !== context) {
        input?.getTracks().forEach((source) => source.stop());
        track?.stop();
        if (context.state !== 'closed') void context.close().catch(() => {});
      }
    }
  }

  disableMicrophone(notify = true) {
    this.generation++;
    const pending = this.pendingContext;
    this.pendingContext = undefined;
    if (pending) void pending.close().catch(() => {});
    const microphone = this.microphone;
    this.microphone = undefined;
    microphone?.input.getTracks().forEach((track) => track.stop());
    microphone?.track.stop();
    if (microphone) void microphone.context.close().catch(() => {});
    if (microphone) {
      this.updateMicrophone();
      if (notify && this.joined) this.send({ type: 'voice-state', voice: true, microphone: false });
    }
  }

  leave(notify = true) {
    if (notify && this.joined) this.send({ type: 'voice-state', voice: false, microphone: false });
    this.joined = false;
    for (const id of this.peers.keys()) this.closePeer(id);
    this.disableMicrophone(false);
  }

  disconnect() {
    this.leave(false);
    this.connectionId = undefined;
    this.participants = [];
  }

  changeVolume(kind: 'input' | 'output', value: number, userId?: string) {
    if (kind === 'input') {
      this.inputVolume = value;
      const microphone = this.microphone;
      if (microphone) microphone.gain.gain.setTargetAtTime(value / 100, microphone.context.currentTime, 0.02);
      return;
    }
    if (userId) this.memberVolumes.set(userId, value);
    else this.outputVolume = value;
    for (const peer of this.peers.values()) peer.audio.volume = this.volume(peer.userId);
  }

  private volume(userId: string) {
    return this.outputVolume * (this.memberVolumes.get(userId) ?? 100) / 10_000;
  }

  private closePeer(id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    peer.connection.close();
    peer.audio.pause();
    peer.audio.srcObject = null;
  }

  private syncPeers() {
    if (!this.connectionId || !this.joined) return;
    const self = this.participants.find((item) => item.connectionId === this.connectionId);
    if (!self?.voice) return;
    const others = this.participants.filter((item) => item.userId !== self.userId && item.voice);
    const active = new Set(others.map((item) => item.connectionId));
    for (const id of this.peers.keys()) if (!active.has(id)) this.closePeer(id);
    for (const item of others) {
      if (this.connectionId < item.connectionId && !this.peers.has(item.connectionId)) {
        this.initiate(item);
      }
    }
  }

  private updateMicrophone() {
    for (const [id, peer] of this.peers) {
      void peer.sender?.replaceTrack(this.microphone?.track ?? null).catch(() => this.peerError(id, peer));
    }
  }

  private peerFor(item: CinemaParticipant, receiving: boolean) {
    const existing = this.peers.get(item.connectionId);
    if (existing) return existing;
    const connection = new RTCPeerConnection({ iceServers: this.iceServers });
    const sender = receiving ? undefined : connection.addTransceiver(this.microphone?.track ?? 'audio', { direction: 'sendrecv' }).sender;
    const audio = new Audio();
    audio.volume = this.volume(item.userId);
    const peer: Peer = { connection, sender, audio, userId: item.userId, remoteCandidates: [], localCandidates: [], descriptionSent: false, queue: Promise.resolve() };
    this.peers.set(item.connectionId, peer);
    connection.onicecandidate = ({ candidate }) => {
      if (!candidate?.candidate || this.peers.get(item.connectionId) !== peer) return;
      const data = { candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex,
        usernameFragment: candidate.usernameFragment };
      if (peer.descriptionSent) this.relay(item.connectionId, { candidate: data });
      else peer.localCandidates.push(data);
    };
    connection.ontrack = ({ track }) => {
      audio.srcObject = new MediaStream([track]);
      void audio.play().catch(() => {
        if (this.peers.get(item.connectionId) === peer) this.report('浏览器阻止了语音播放，请点击“播放语音”。');
      });
    };
    connection.onconnectionstatechange = () => {
      if (connection.connectionState === 'failed') this.report(`暂时无法与 ${item.displayName} 建立语音连接。`);
    };
    return peer;
  }

  private relay(target: string, signal: CinemaSignal) {
    this.send({ type: 'voice-signal', target, signal });
  }

  private async sendDescription(id: string, peer: Peer, description: RTCSessionDescriptionInit) {
    peer.descriptionSent = false;
    await peer.connection.setLocalDescription(description);
    if (this.peers.get(id) !== peer) return;
    const state = peer.connection.localDescription;
    if (state && (state.type === 'offer' || state.type === 'answer')) this.relay(id, { description: { type: state.type, sdp: state.sdp } });
    peer.descriptionSent = true;
    for (const candidate of peer.localCandidates.splice(0)) this.relay(id, { candidate });
  }

  private initiate(item: CinemaParticipant) {
    try {
      const peer = this.peerFor(item, false);
      peer.queue = peer.connection.createOffer().then((offer) => this.sendDescription(item.connectionId, peer, offer))
        .catch(() => this.peerError(item.connectionId, peer));
    } catch {
      this.report('浏览器暂时无法建立语音连接。');
    }
  }

  signal(id: string, signal: CinemaSignal) {
    const item = this.participants.find((member) => member.connectionId === id && member.voice);
    if (!this.joined || !item || !this.connectionId) return;
    try {
      const offer = 'description' in signal && signal.description.type === 'offer';
      if (offer && this.connectionId < id) return;
      const peer = this.peers.get(id) ?? (offer ? this.peerFor(item, true) : undefined);
      if (!peer) return;
      peer.queue = peer.queue.then(async () => {
        if (this.peers.get(id) !== peer) return;
        if ('candidate' in signal) {
          if (peer.connection.remoteDescription) await peer.connection.addIceCandidate(signal.candidate);
          else peer.remoteCandidates.push(signal.candidate);
          return;
        }
        await peer.connection.setRemoteDescription(signal.description);
        for (const candidate of peer.remoteCandidates.splice(0)) await peer.connection.addIceCandidate(candidate);
        if (offer) {
          const audio = peer.connection.getTransceivers().find(({ receiver }) => receiver.track.kind === 'audio');
          if (!audio || this.peers.get(id) !== peer) return;
          audio.direction = 'sendrecv';
          peer.sender = audio.sender;
          await audio.sender.replaceTrack(this.microphone?.track ?? null);
          await this.sendDescription(id, peer, await peer.connection.createAnswer());
        }
      }).catch(() => this.peerError(id, peer));
    } catch {
      this.report('浏览器暂时无法建立语音连接。');
    }
  }

  private peerError(id: string, peer: Peer) {
    if (this.peers.get(id) === peer) this.report('语音连接中断，请重新进入语音聊天。');
  }

  async playAudio() {
    const results = await Promise.allSettled([...this.peers.values()].filter(({ audio }) => audio.srcObject).map(({ audio }) => audio.play()));
    if (results.every(({ status }) => status === 'fulfilled')) this.report('');
  }
}
