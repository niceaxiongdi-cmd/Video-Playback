import 'dart:convert';
import 'dart:io';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';

void main() {
  test(
      'NDJSON handles split UTF-8, credentials, final citations and missing completion',
      () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final api = ApiClient(Uri.parse('http://127.0.0.1:${server.port}'));
    addTearDown(api.close);
    var streamCalls = 0;
    server.listen((req) async {
      if (req.uri.path == '/api/auth/me') {
        req.response.headers.contentType = ContentType.json;
        req.response.cookies.add(Cookie('frame_access', 'fixture'));
        req.response.write('{}');
        await req.response.close();
        return;
      }
      expect(req.uri.path, '/api/ai/stream');
      expect(req.headers.value('cookie'), 'frame_access=fixture');
      expect(req.headers.value('x-frame-request'), '1');
      final payload = jsonDecode(await utf8.decoder.bind(req).join()) as Map;
      expect(payload['conversationId'], 'a' * 32);
      streamCalls++;
      req.response.headers.contentType =
          ContentType('application', 'x-ndjson', charset: 'utf-8');
      final bytes =
          utf8.encode('${jsonEncode({'type': 'delta', 'text': '字幕'})}\n');
      final at = bytes.indexOf(0xe5) + 1;
      req.response.add(bytes.sublist(0, at));
      await req.response.flush();
      req.response.add(bytes.sublist(at));
      await req.response.flush();
      if (streamCalls == 1) {
        req.response.write('${jsonEncode({
              'type': 'done',
              'mode': 'ai',
              'text': '字幕[1]',
              'citations': [
                {'number': 1, 'title': '字幕'}
              ]
            })}\n');
      }
      await req.response.close();
    });
    await api.get('/api/auth/me');
    final events = await api.assistantEvents(
        {'prompt': '字幕', 'conversationId': 'a' * 32},
        cancel: CancelToken()).toList();
    expect(events.first['text'], '字幕');
    expect(events.last['text'], '字幕[1]');
    expect((events.last['citations'] as List).single['number'], 1);
    await expectLater(
        api.assistantEvents({'prompt': '中断', 'conversationId': 'a' * 32},
            cancel: CancelToken()).toList(),
        throwsA(isA<ApiException>()));
  });
}
