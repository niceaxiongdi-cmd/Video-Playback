import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';
import 'package:soraplay_mobile/models/account.dart';
import 'package:soraplay_mobile/models/assistant.dart';
import 'package:soraplay_mobile/services/soraplay_service.dart';
import 'package:soraplay_mobile/features/player/video_assistant_panel.dart';

class MediaFixture extends SoraPlayService {
  MediaFixture() : super(ApiClient(Uri.parse('https://example.test')));
  @override
  bool get hasSession => true;
  @override
  Future<Account?> currentAccount() async =>
      const Account(uid: '1', name: '测试', bio: '', following: 0, followers: 0);
  int? askedAt;
  @override
  Future<Map<String, dynamic>> mediaAnalysis(String id, String kind,
      {bool start = false}) async {
    if (kind == 'transcript') {
      return {
        'status': 'ready',
        'cues': [
          {'startMs': 5000, 'endMs': 7000, 'text': '真实字幕'}
        ]
      };
    }
    if (kind == 'summary') {
      return {
        'status': 'ready',
        'summary': {
          'overview': '完整摘要',
          'knowledgePoints': [
            {
              'text': '关键知识',
              'references': [
                {'startMs': 5000, 'endMs': 7000}
              ]
            }
          ],
          'chapters': [
            {
              'title': '章节一',
              'summary': '章节摘要',
              'startMs': 5000,
              'endMs': 7000,
              'keyPoints': []
            }
          ]
        }
      };
    }
    return {
      'status': 'ready',
      'analysis': {'frames': []}
    };
  }

  @override
  Future<Map<String, dynamic>> askVisual(String id, String question,
      {int? atMs}) async {
    askedAt = atMs;
    return {
      'answer': '蓝色画面',
      'uncertain': false,
      'references': [
        {'timeMs': 5000, 'id': 'at-5000'}
      ]
    };
  }
}

void main() {
  test('time input rejects impossible minutes and supports hours', () {
    expect(mediaTime('01:02:03'), 3723000);
    expect(mediaTime('02:60'), isNull);
    expect(mediaClock(3723000), '1:02:03');
  });
  testWidgets(
      'mobile analysis shows cues, toggles captions, seeks chapters and submits exact-time VQA',
      (tester) async {
    final service = MediaFixture();
    addTearDown(service.close);
    var seek = -1, captions = false;
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: SingleChildScrollView(
                child: VideoAssistantPanel(
                    service: service,
                    videoId: 'a' * 36,
                    creatorUid: '1',
                    onSeek: (ms) => seek = ms,
                    onCaptions: (cues, value) {
                      captions = value;
                      expect(cues.single.text, '真实字幕');
                    })))));
    await tester.pumpAndSettle();
    await tester.tap(find.text('字幕与时间轴'));
    await tester.pumpAndSettle();
    expect(find.text('真实字幕'), findsOneWidget);
    await tester.tap(find.byType(Switch));
    await tester.pumpAndSettle();
    expect(captions, true);
    await tester.tap(find.text('真实字幕'));
    expect(seek, 5000);
    await tester.tap(find.text('字幕与时间轴'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('摘要、章节与知识点'));
    await tester.pumpAndSettle();
    expect(find.text('完整摘要'), findsOneWidget);
    expect(find.text('• 关键知识'), findsOneWidget);
    await tester.tap(find.text('00:05').first);
    expect(seek, 5000);
    await tester.tap(find.text('摘要、章节与知识点'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('画面问答'));
    await tester.tap(find.text('画面问答'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, '00:05');
    await tester.enterText(find.byType(TextField).last, '画面是什么颜色');
    await tester.ensureVisible(find.text('提问'));
    await tester.tap(find.text('提问'));
    await tester.pumpAndSettle();
    expect(service.askedAt, 5000);
    expect(find.text('蓝色画面'), findsOneWidget);
    expect(find.text('画面 00:05'), findsOneWidget);
  });
}
