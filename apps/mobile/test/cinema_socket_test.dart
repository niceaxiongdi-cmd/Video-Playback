import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';
import 'package:soraplay_mobile/features/watch_together/cinema_room.dart';
import 'package:soraplay_mobile/services/soraplay_service.dart';

const members = {
  'type': 'members',
  'participants': [
    {'connectionId': 'a', 'userId': 'one', 'displayName': 'A', 'voice': false},
    {'connectionId': 'b', 'userId': 'two', 'displayName': 'B', 'voice': false}
  ]
};
const ready = {
  'type': 'ready',
  'connectionId': 'a',
  'room': {
    'ownerId': 'one',
    'playback': {'updatedAt': 1000, 'position': 7, 'rate': 1, 'playing': false}
  },
  'history': [],
  'iceServers': [],
  'serverTime': 2000
};
Packet line(String id, String kind, String user) => {
      'type': 'chat',
      'message': {
        'id': id,
        'kind': kind,
        'userId': user,
        'name': user,
        'text': id
      }
    };

void main() {
  test(
      'Authenticated cinema connection sends chat and controls, receives synced state',
      () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final service = SoraPlayService(
        ApiClient(Uri.parse('http://127.0.0.1:${server.port}')));
    addTearDown(service.close);
    final sent = Completer<void>();
    server.listen((request) async {
      if (request.uri.path == '/api/auth/me') {
        request.response.cookies.add(Cookie('frame_access', 'test'));
        request.response.headers.contentType = ContentType.json;
        request.response.write('{}');
        await request.response.close();
        return;
      }
      expect(request.uri.path, '/api/cinema/socket');
      expect(request.uri.queryParameters['room'], 'test');
      expect(request.headers.value('cookie'), 'frame_access=test');
      final ws = await WebSocketTransformer.upgrade(request);
      ws
        ..add(jsonEncode(members))
        ..add(jsonEncode(ready));
      final frames = await ws.take(2).map((e) => jsonDecode(e)).toList();
      expect(frames.first, {'type': 'chat', 'text': 'hello'});
      expect(frames.last['playback']['position'], 9);
      sent.complete();
    });
    final room = CinemaRoom(service, 'test', () {}, fail);
    addTearDown(room.dispose);
    room.addListener(() {
      if (room.connected && room.host) {
        expect(room.position, 7000);
        room.draft.text = 'hello';
        room.post();
        room.seek(9000);
      }
    });
    unawaited(room.connect());
    await sent.future.timeout(const Duration(seconds: 5));
  });
}
