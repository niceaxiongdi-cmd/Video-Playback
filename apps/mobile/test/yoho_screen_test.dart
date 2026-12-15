import 'package:flutter/material.dart';
import 'package:dio/dio.dart';
import 'package:soraplay_mobile/models/assistant.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';
import 'package:soraplay_mobile/features/messages/yoho_screen.dart';
import 'package:soraplay_mobile/services/soraplay_service.dart';

class _Assistant extends SoraPlayService {
  _Assistant() : super(ApiClient(Uri.parse('https://example.test')));
  final calls = <List<Map<String, String>>>[];
  final conversationIds = <String?>[];

  @override
  Stream<AssistantEvent> watchYoho(
      String prompt, List<Map<String, String>> history,
      {required String conversationId, required CancelToken cancel}) async* {
    calls.add(history);
    conversationIds.add(conversationId);
    yield const AssistantEvent('delta', '回复 ');
    if (prompt == '中断') throw const ApiException('回复中断，请重试。');
    yield AssistantEvent('delta', prompt);
    yield AssistantEvent('done', '回复 $prompt',
        mode: prompt == '回声'
            ? 'echo'
            : prompt == '我的账号信息'
                ? 'account'
                : 'ai');
  }
}

class _VideoLinks extends _Assistant {
  @override
  Stream<AssistantEvent> watchYoho(
      String prompt, List<Map<String, String>> history,
      {required String conversationId, required CancelToken cancel}) async* {
    yield const AssistantEvent('done', '1. 春之彼方\n/watch/spring-beyond',
        mode: 'account');
  }
}

void main() {
  testWidgets(
      'assistant video results offer a playback button and built-in videos resolve locally',
      (tester) async {
    final service = _VideoLinks();
    addTearDown(service.close);
    final sample = await service.video('spring-beyond');
    expect(sample.openFilm, isNotNull);
    await tester.pumpWidget(MaterialApp(home: YohoScreen(service: service)));
    await tester.enterText(find.byType(TextField), '推荐动画视频');
    await tester.tap(find.byTooltip('发送'));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(TextButton, '打开第1个视频'), findsOneWidget);
  });
  testWidgets('yoho chat excludes echoes and clears prior turns',
      (tester) async {
    final service = _Assistant();
    addTearDown(service.close);
    await tester.pumpWidget(MaterialApp(home: YohoScreen(service: service)));
    Future<void> send(String text) async {
      await tester.enterText(find.byType(TextField), text);
      await tester.tap(find.byTooltip('发送'));
      await tester.pumpAndSettle();
      expect(find.text('回复 $text'), findsOneWidget);
    }

    await send('回声');
    await send('我的账号信息');
    await send('视频');
    expect(service.calls.last, isEmpty);
    await send('追问');
    expect(service.conversationIds.toSet().length, 1);
    expect(service.calls.last.single['answer'], '回复 视频');
    await tester.tap(find.byTooltip('清空对话'));
    await tester.pumpAndSettle();
    expect(find.text('回复 视频'), findsNothing);
    await send('新会话');
    expect(service.conversationIds.toSet().length, 2);
    expect(service.calls.last, isEmpty);
  });

  testWidgets('partial responses never enter follow-up history after failure',
      (tester) async {
    final service = _Assistant();
    addTearDown(service.close);
    await tester.pumpWidget(MaterialApp(home: YohoScreen(service: service)));
    await tester.enterText(find.byType(TextField), '中断');
    await tester.tap(find.byTooltip('发送'));
    await tester.pumpAndSettle();
    expect(find.text('回复中断，请重试。'), findsOneWidget);
    expect(find.text('回复 '), findsNothing);
    await tester.enterText(find.byType(TextField), '新问题');
    await tester.tap(find.byTooltip('发送'));
    await tester.pumpAndSettle();
    expect(service.calls.last, isEmpty);
    expect(find.text('回复 新问题'), findsOneWidget);
  });
}
