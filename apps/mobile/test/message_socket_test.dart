import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';

void main() {
  test('Authenticated socket receives pushes without sending a message',
      () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final origin = 'http://127.0.0.1:${server.port}';
    final client = ApiClient(Uri.parse(origin));
    addTearDown(client.close);
    server.listen((request) async {
      if (request.uri.path == '/api/auth/me') {
        request.response.cookies.add(Cookie('frame_access', 'fixture'));
        request.response.headers.contentType = ContentType.json;
        request.response.write('{}');
        await request.response.close();
        return;
      }
      expect(request.uri.path, '/api/messages/socket');
      expect(request.headers.value('origin'), origin);
      expect(request.headers.value('cookie'), 'frame_access=fixture');
      final socket = await WebSocketTransformer.upgrade(request);
      socket.add('{"type":"message"}');
      socket.add('{"type":"direct-messages-read"}');
      await socket.close();
    });
    expect(
        await client
            .messageEvents()
            .toList()
            .timeout(const Duration(seconds: 5)),
        ['connected', 'message', 'direct-messages-read']);
  });
}
