import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../services/soraplay_service.dart';

typedef Packet = Map<String, dynamic>;

class CinemaRoom extends ChangeNotifier {
  CinemaRoom(this.service, this.id, this.sync, this.notice);
  final SoraPlayService service;
  final String id;
  final VoidCallback sync;
  final ValueChanged<String> notice;
  static const audio = MethodChannel('soraplay/cinema');
  final draft = TextEditingController();
  final chat = <Packet>[];
  final overlays = <Packet>[];
  List<Packet> participants = [];
  final volumes = <String, double>{};
  String connection = '', owner = '';
  List<dynamic> servers = [];
  bool connected = false,
      voice = false,
      mic = false,
      changing = false,
      danmaku = true,
      fullscreen = false;
  String state = '连接中…';
  String? get self => participants
      .where((m) => m['connectionId'] == connection)
      .firstOrNull?['userId'];
  bool get host => self == owner;
  List<Packet> get people => {
        for (final person in [
          ...participants,
          ...participants.where((m) => m['voice'] == true)
        ])
          person['userId']: person
      }.values.toList();
  WebSocket? socket;
  HttpClient? transport;
  Timer? retry;
  bool closed = false;
  int lane = 0;
  int attempts = 0;
  Packet? playback;
  final clock = Stopwatch();
  int initialMs = 0;
  double get rate => (playback?['rate'] as num?)?.toDouble() ?? 1;
  bool get playing => playback?['playing'] == true;
  int get position =>
      initialMs + (playing ? (clock.elapsedMilliseconds * rate).round() : 0);

  Future<void> connect() async {
    if (closed) return;
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 6);
    transport = client;
    try {
      final ws = await service.cinemaSocket(id, client);
      if (closed) {
        await ws.close();
        return;
      }
      socket = ws;
      ws.pingInterval = const Duration(seconds: 18);
      await for (final frame in ws) {
        if (closed) break;
        if (frame is String) receive(jsonDecode(frame) as Packet);
      }
    } catch (_) {
      // Recover from a dropped network or an expired socket using the current session.
    } finally {
      client.close(force: true);
      socket = null;
      if (!closed) {
        leaveVoice(notify: false);
        connected = false;
        participants = [];
        chat.clear();
        connection = '';
        state = '连接中断，正在重连…';
        notifyListeners();
        retry = Timer(Duration(seconds: 1 << attempts.clamp(0, 4)), connect);
        attempts++;
      }
    }
  }

  void receive(Packet e) {
    if (closed) return;
    final type = e['type'];
    if (type == 'ready') {
      connection = e['connectionId'];
      owner = e['room']['ownerId'];
      servers = e['iceServers'] ?? [];
      connected = true;
      attempts = 0;
      state = '已连接';
      final merged = <String, Packet>{
        for (final line in [...e['history'], ...chat]) line['id']: line
      };
      chat
        ..clear()
        ..addAll(merged.values);

      apply(e['room']['playback'], e['serverTime']);
    } else if (type == 'playback') {
      apply(e['playback'], e['serverTime']);
    } else if (type == 'members') {
      participants = e['participants'] is List
          ? (e['participants'] as List).cast<Packet>()
          : [];
      if (voice) bridge({'type': 'members', 'participants': participants});
    } else if (type == 'chat') {
      final line = e['message'] as Packet;
      if (chat.any((m) => m['id'] == line['id'])) return;
      chat.add(line);
      if (chat.length > 200) chat.removeAt(0);
      if (fullscreen &&
          danmaku &&
          line['kind'] == 'chat' &&
          self != null &&
          line['userId'] != self) {
        if (overlays.length >= 8) overlays.removeAt(0);
        overlays.add({...line, 'lane': lane++ % 5});
      }
    } else if (type == 'voice-signal') {
      if (voice) bridge(e);
      return;
    } else if (type == 'error') {
      notice(e['message'] ?? '影院操作失败');
    }
    notifyListeners();
  }

  void apply(Packet next, int serverTime) {
    if (playback != null && next['updatedAt'] < playback!['updatedAt']) return;
    playback = next;
    final lag = (serverTime - (next['updatedAt'] as int)).clamp(0, 86400000);
    initialMs =
        ((next['position'] as num) * 1000 + (playing ? lag * rate : 0)).round();
    clock
      ..reset()
      ..start();
    sync();
  }

  bool send(Packet data) {
    if (!connected || socket?.readyState != WebSocket.open) {
      notice('影院暂未连接');
      return false;
    }
    socket!.add(jsonEncode(data));
    return true;
  }

  void post() {
    final text = draft.text.trim();
    if (text.isEmpty) return;
    if (text.length > 280) {
      notice('消息不能超过 280 个字符');
      return;
    }
    if (send({'type': 'chat', 'text': text})) draft.clear();
  }

  void seek(int ms, {double? speed, bool? play}) {
    if (host) {
      send({
        'type': 'playback',
        'playback': {
          'position': ms / 1000,
          'playing': play ?? playing,
          'rate': speed ?? rate
        }
      });
    }
  }

  Future<void> bridge(Packet event) async {
    if (!voice || closed) return;
    try {
      await audio.invokeMethod<void>('event', jsonEncode(event));
    } catch (_) {
      if (!closed && voice) {
        leaveVoice();
        notice('设备暂不支持影院语音');
      }
    }
  }

  void joinVoice() {
    if (!connected || voice) return;
    voice = true;
    audio.setMethodCallHandler((call) async {
      if (closed || !voice) return;
      final e = jsonDecode(call.arguments as String) as Packet;
      if (e['type'] == 'notice') {
        if (e['message'] != '') notice(e['message']);
      } else if (e['type'] == 'mic') {
        mic = e['enabled'] == true;
        changing = false;
        notifyListeners();
      } else if (e['type'] == 'voice-state' || e['type'] == 'voice-signal') {
        send(e);
      }
    });
    bridge(
        {'type': 'ready', 'connectionId': connection, 'iceServers': servers});
    bridge({'type': 'members', 'participants': participants});
    bridge({'type': 'join'});
    notifyListeners();
  }

  Future<void> toggleMic() async {
    if (!voice || changing) return;
    changing = true;
    notifyListeners();
    try {
      if (!mic &&
          await const MethodChannel('soraplay/chat')
                  .invokeMethod<bool>('mic') !=
              true) {
        throw Exception();
      }
      if (!closed && voice) await bridge({'type': 'mic', 'enabled': !mic});
    } catch (_) {
      if (closed) return;
      changing = false;
      notice('请允许麦克风权限后重试');
      notifyListeners();
    }
  }

  void leaveVoice({bool notify = true}) {
    if (!voice) return;
    if (notify && connected) {
      send({'type': 'voice-state', 'voice': false, 'microphone': false});
    }
    voice = false;
    changing = false;
    mic = false;
    volumes.clear();
    audio.setMethodCallHandler(null);
    unawaited(audio.invokeMethod<void>('close').catchError((_) {}));
    if (!closed) notifyListeners();
  }

  void volume(String user, double value) {
    volumes[user] = value;
    bridge({
      'type': 'volume',
      'kind': user == self ? 'input' : 'output',
      'value': value.round(),
      if (user != self) 'userId': user
    });
    notifyListeners();
  }

  @override
  void dispose() {
    closed = true;
    leaveVoice(notify: false);
    retry?.cancel();
    socket?.close();
    transport?.close(force: true);
    draft.dispose();
    super.dispose();
  }
}
