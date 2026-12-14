import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';
import 'package:soraplay_mobile/features/messages/yoho_screen.dart';
import 'package:soraplay_mobile/services/soraplay_service.dart';

class _Assistant extends SoraPlayService {
  _Assistant() : super(ApiClient(Uri.parse('https://example.test')));
  final calls = <List<Map<String, String>>>[];

  @override
  Future<({String text, bool includeInHistory})> askYoho(
      String prompt, List<Map<String, String>> history) async {
    calls.add(history);
    return (text: '回复 $prompt', includeInHistory: prompt != '回声' && prompt != '我的账号信息');
  }
}

void main() {
  testWidgets('yoho chat excludes echoes and clears prior turns', (tester) async {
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
    expect(service.calls.last.single['answer'], '回复 视频');
    await tester.tap(find.byTooltip('清空对话'));
    await tester.pumpAndSettle();
    expect(find.text('回复 视频'), findsNothing);
    await send('新会话');
    expect(service.calls.last, isEmpty);
  });
}
