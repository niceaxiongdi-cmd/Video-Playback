import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';
import 'package:soraplay_mobile/features/watch_together/cinema_chat.dart';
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
  testWidgets(
      'Cinema shows presence and only new remote messages fly in fullscreen',
      (tester) async {
    final service = SoraPlayService(ApiClient(Uri.parse('http://127.0.0.1')));
    addTearDown(service.close);
    final room = CinemaRoom(service, 'test', () {}, fail);
    addTearDown(room.dispose);
    room
      ..receive(ready)
      ..receive(members)
      ..receive(line('a', 'join', 'one'))
      ..receive(line('b', 'leave', 'two'));
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            appBar: AppBar(actions: [CinemaActions(room: room)]),
            body: CinemaChat(room: room))));
    expect(find.text('2 人'), findsOneWidget);
    expect(find.textContaining('加入了影院'), findsOneWidget);
    expect(find.textContaining('已退出影院'), findsOneWidget);
    expect(find.byTooltip('语音聊天'), findsOneWidget);
    await tester.pumpWidget(
        MaterialApp(home: Scaffold(body: CinemaDanmaku(room: room))));
    room
      ..fullscreen = true
      ..receive(line('mine', 'chat', 'one'))
      ..receive(line('guest', 'chat', 'two'))
      ..receive(line('new', 'join', 'two'));
    await tester.pump();
    expect(find.text('two：guest'), findsOneWidget);
    expect(room.overlays.length, 1);
    await tester.pump(const Duration(seconds: 9));
    expect(room.overlays, isEmpty);
  });
}
