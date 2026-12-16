import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';
import 'package:soraplay_mobile/features/player/android_video_surface.dart';
import 'package:soraplay_mobile/features/player/player_screen.dart';
import 'package:soraplay_mobile/features/player/video_comments.dart';
import 'package:soraplay_mobile/models/favorite_folder.dart';
import 'package:soraplay_mobile/models/inbox.dart';
import 'package:soraplay_mobile/models/video_comment.dart';
import 'package:soraplay_mobile/models/video_engagement.dart';
import 'package:soraplay_mobile/models/video_playback.dart';
import 'package:soraplay_mobile/models/video_summary.dart';
import 'package:soraplay_mobile/services/soraplay_service.dart';

void main() {
  test('Comment timestamps use elapsed time through exactly 72 hours', () {
    final date = DateTime(2026, 12, 4, 9, 5);
    for (final entry in {59: '刚刚', 60: '1分钟前', 3600: '1小时前',
      86400: '1天前', 259200: '3天前', 259201: '2026-12-04 09:05'}.entries) {
      expect(commentTime(date, date.add(Duration(seconds: entry.key))), entry.value);
    }
  });
  testWidgets('Offers sorted qualities and requests the selected episode',
      (tester) async {
    tester.view.physicalSize = const Size(412, 915);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final service = _PlayerTestService();
    addTearDown(service.close);
    final orientations = <List<Object?>>[];
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'SystemChrome.setPreferredOrientations') {
        orientations.add(call.arguments as List<Object?>);
      }
      return null;
    });
    addTearDown(() =>
        messenger.setMockMethodCallHandler(SystemChannels.platform, null));

    await tester.pumpWidget(MaterialApp(
      home: PlayerScreen(video: await service.video('first'), service: service),
    ));
    await tester.pumpAndSettle();

    expect(service.requestedPaths, ['/api/videos/first/media?quality=1080']);
    final quality = find.byTooltip('清晰度');
    final fullscreen = find.byTooltip('全屏');
    expect(tester.getCenter(quality).dx,
        lessThan(tester.getCenter(fullscreen).dx));
    expect(find.text('360p'), findsNothing);
    await tester.tap(quality);
    await tester.pumpAndSettle();
    expect(tester.getCenter(find.text('360p')).dy,
        lessThan(tester.getCenter(find.text('1080p')).dy));
    await tester.tap(find.text('测试第一集'));
    await tester.pumpAndSettle();
    expect(find.text('360p'), findsNothing);
    await tester.tap(quality);
    await tester.pumpAndSettle();

    await tester.tap(find.text('360p'));
    await tester.pumpAndSettle();
    expect(service.requestedPaths.last, '/api/videos/first/media?quality=360');

    await tester.tap(find.text('第 2 集'));
    await tester.pumpAndSettle();
    expect(find.text('测试第二集'), findsOneWidget);
    expect(service.requestedPaths.last, '/api/videos/second/media');

    await tester.tap(find.byTooltip('全屏'));
    await tester.pumpAndSettle();
    expect(find.byTooltip('退出全屏'), findsOneWidget);
    expect(find.text('测试第二集'), findsNothing);
    expect(orientations.last, [
      'DeviceOrientation.landscapeLeft',
      'DeviceOrientation.landscapeRight'
    ]);
    await tester.tap(find.byTooltip('退出全屏'));
    await tester.pumpAndSettle();
    expect(find.text('测试第二集'), findsOneWidget);
    expect(orientations.last, ['DeviceOrientation.portraitUp']);
    expect(service.requestedPaths, hasLength(3));
  });

  testWidgets('Switches between details and comments, reacting and replying',
      (tester) async {
    tester.view.physicalSize = const Size(412, 915);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final service = _PlayerTestService();
    addTearDown(service.close);
    await tester.pumpWidget(MaterialApp(
      home: PlayerScreen(video: await service.video('first'), service: service),
    ));
    await tester.pumpAndSettle();

    // 详情栏：标题、点赞 / 收藏 / 分享计数与 30 条相关推荐。
    expect(find.text('详情'), findsOneWidget);
    expect(find.text('评论 9'), findsOneWidget);
    expect(find.text('测试第一集'), findsOneWidget);
    expect(find.text('7'), findsOneWidget);
    expect(find.text('3'), findsOneWidget);
    expect(find.text('5'), findsOneWidget);
    expect(find.text('30 条'), findsOneWidget);

    // 点击切到评论栏。
    await tester.tap(find.text('评论 9'));
    await tester.pumpAndSettle();
    expect(find.text('这支片子拍得真好。'), findsOneWidget);
    expect(find.text('阿岚'), findsOneWidget);
    expect(find.text('分享你的观看感受…'), findsOneWidget);
    expect(find.text('加载更多评论'), findsOneWidget);

    // 左右滑动可以切回详情栏。
    await tester.drag(find.byType(TabBarView), const Offset(320, 0));
    await tester.pumpAndSettle();
    expect(find.text('测试第一集'), findsOneWidget);

    await tester.drag(find.byType(TabBarView), const Offset(-320, 0));
    await tester.pumpAndSettle();
    expect(find.text('这支片子拍得真好。'), findsOneWidget);

    // 点赞与不满互斥。
    await tester.tap(find.byTooltip('点赞').first);
    await tester.pumpAndSettle();
    expect(service.reactions, ['like']);
    await tester.tap(find.byTooltip('踩').first);
    await tester.pumpAndSettle();
    expect(service.reactions, ['like', 'dislike']);

    await tester.enterText(find.byType(TextField), '想问 @');
    await tester.pumpAndSettle();
    expect(find.text('好友'), findsOneWidget);
    expect(find.text('yoho助手'), findsOneWidget);
    expect(find.text('好友甲'), findsOneWidget);
    expect(find.text('已关注'), findsNothing);
    await tester.enterText(find.byType(TextField), '想问 @小');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pumpAndSettle();
    expect(find.text('已关注'), findsOneWidget);
    expect(find.text('好友甲'), findsOneWidget);
    await tester.tap(find.text('小明'));
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, '想问 @小明 ');
    await tester.enterText(find.byType(TextField), '');
    await tester.tap(find.byTooltip('提及好友或 yoho助手'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('yoho助手'));
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, '@yoho助手 ');

    // 回复某条评论并发送。
    await tester.tap(find.byTooltip('回复').last);
    await tester.pumpAndSettle();
    expect(find.text('回复木木'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '同意，视角很生活。');
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.send_rounded));
    await tester.pumpAndSettle();
    expect(service.posted, ['同意，视角很生活。']);
    expect(service.targets, ['c2']);
    final childAction = find.byTooltip('回复').last;
    await tester.ensureVisible(childAction);
    await tester.pumpAndSettle();
    await tester.tap(childAction);
    await tester.pumpAndSettle();
    expect(find.text('回复小风'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '我也喜欢这段');
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.send_rounded));
    await tester.pumpAndSettle();
    expect(service.targets, ['c2', 'c3']);
    final child = find.text('这是子评论');
    final reply = find.text('回复小风：我也喜欢这段');
    expect(reply, findsOneWidget);
    expect(tester.getTopLeft(reply).dx, tester.getTopLeft(child).dx);
    final view = find.text('查看对话').first;
    await tester.ensureVisible(view);
    await tester.pumpAndSettle();
    await tester.tap(view);
    await tester.pumpAndSettle();
    expect(find.text('← 返回全部回复'), findsOneWidget);
    expect(find.text('查看对话'), findsNothing);
  });

  testWidgets('Hides controls during playback and brings them back on tap',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    final service = _PlayerTestService(provideSource: true);
    addTearDown(service.close);
    final messenger = tester.binding.defaultBinaryMessenger;
    MethodChannel? playerChannel;
    var playing = false;
    var createdSurfaces = 0;
    messenger.setMockMethodCallHandler(const MethodChannel('soraplay/video'),
        (call) async {
      if (call.method == 'create') {
        createdSurfaces++;
        const id = 42;
        playerChannel = const MethodChannel('soraplay/video/$id');
        messenger.setMockMethodCallHandler(playerChannel!, (call) async {
          if (call.method == 'play' || call.method == 'pause') {
            playing = call.method == 'play';
          }
          if (call.method == 'status') {
            return {
              'ready': true,
              'failed': false,
              'hasFrame': true,
              'playing': playing,
              'position': 5000,
              'duration': 60000,
            };
          }
          return null;
        });
        return id;
      }
      return null;
    });
    addTearDown(() {
      messenger.setMockMethodCallHandler(
          const MethodChannel('soraplay/video'), null);
      if (playerChannel case final channel?) {
        messenger.setMockMethodCallHandler(channel, null);
      }
    });
    await tester.pumpWidget(MaterialApp(
      home: PlayerScreen(video: await service.video('first'), service: service),
    ));
    await tester.pumpAndSettle();
    expect(find.byType(AndroidVideoSurface), findsOneWidget);
    final fullscreen = find.byTooltip('全屏');
    final videoPicture = find.byKey(const ValueKey('player-picture'));

    final normalSize = tester.view.physicalSize;
    addTearDown(tester.view.resetPhysicalSize);
    await tester.tap(fullscreen);
    tester.view.physicalSize = const Size(915, 412);
    await tester.pumpAndSettle();
    expect(tester.getSize(videoPicture), const Size(915, 412));
    expect(find.byTooltip('播放').hitTestable(), findsOneWidget);
    expect(createdSurfaces, 1);
    expect(tester.getSize(find.byType(Texture)).height, 412);
    expect(
        tester.getCenter(find.byType(Texture)), tester.getCenter(videoPicture));
    await tester.tap(find.byTooltip('退出全屏'));
    tester.view.physicalSize = normalSize;
    await tester.pumpAndSettle();

    await tester.tap(find.byTooltip('播放'));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(fullscreen.hitTestable(), findsNothing);

    await tester.tap(videoPicture);
    await tester.pumpAndSettle();
    expect(fullscreen.hitTestable(), findsOneWidget);
    await tester.pump(const Duration(seconds: 3));
    await tester.pumpAndSettle();
    expect(fullscreen.hitTestable(), findsNothing);

    await tester.tap(videoPicture);
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('暂停'));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(fullscreen.hitTestable(), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}

class _PlayerTestService extends SoraPlayService {
  _PlayerTestService({this.provideSource = false})
      : super(ApiClient(Uri.parse('https://example.test')));

  final bool provideSource;
  final requestedPaths = <String>[];
  final reactions = <String?>[];
  final posted = <String>[];
  final targets = <String?>[];

  @override
  Future<List<VideoSummary>> recommendations(String id) async =>
      [for (var index = 0; index < 30; index++) _recommended(index)];

  VideoSummary _recommended(int index) => VideoSummary(
        id: 'recommended-$index',
        title: '推荐视频 $index',
        creator: 'YohoPlay 影像',
        description: '',
        category: null,
        poster: null,
        media: null,
      );

  @override
  Future<VideoEngagement> engagement(String id) async => const VideoEngagement(
        liked: false,
        likeCount: 7,
        favoriteCount: 3,
        shareCount: 5,
        favorited: false,
      );

  @override
  Future<List<FavoriteFolder>> favoriteFolders() async => const [
        FavoriteFolder(id: 'default', name: '默认收藏夹', videoIds: []),
      ];

  @override
  Future<({List<ChatPeer> items, bool hasMore})> mentionUsers(String query, int page) async =>
      (items: [ChatPeer(uid: '000000002', name: query.isEmpty ? '好友甲' : '小明')], hasMore: false);

  @override
  Future<VideoCommentPage> comments(String videoId,
          {int page = 1, String? parentId, int? limit, String sort = 'likes', String? conversation}) async =>
      VideoCommentPage(
        items: parentId != null
            ? [VideoComment(id: 'c3', parentId: 'c2', body: '这是子评论',
                authorId: 'u3', authorName: '小风', createdAt: DateTime(2026, 12, 11),
                hasConversation: targets.contains('c3')),
                if (targets.contains('c3')) VideoComment(id: 'c4', parentId: 'c2',
                    body: posted.last, replyToName: '小风', hasConversation: true,
                    authorId: 'me', authorName: '我', createdAt: DateTime(2026, 12, 12))]
            : [
                VideoComment(
                  id: 'c1',
                  parentId: null,
                  body: '这支片子拍得真好。',
                  authorId: 'u1',
                  authorName: '阿岚',
                  createdAt: DateTime(2026, 12, 10),
                  likeCount: 4,
                  dislikeCount: 1,
                ),
                VideoComment(
                  id: 'c2',
                  parentId: null,
                  body: '卡车视角很有生活气息。',
                  authorId: 'u2',
                  authorName: '木木',
                  createdAt: DateTime(2026, 12, 11),
                  replyCount: 2,
                ),
              ],        page: 1,
        pageSize: 10,
        total: 9,
        commentCount: 9,
      );

  @override
  Future<VideoComment> addComment(String videoId, String body,
      {String? parentId}) async {
    posted.add(body);
    targets.add(parentId);
    return VideoComment(
      id: 'new',
      parentId: parentId == 'c3' ? 'c2' : parentId,
      replyToName: parentId == 'c3' ? '小风' : null,
      body: body,
      authorId: 'me',
      authorName: '我',
      createdAt: DateTime(2026, 12, 12),
    );
  }

  @override
  Future<CommentReactionResult> reactToComment(
      String videoId, String commentId, String? reaction) async {
    reactions.add(reaction);
    return CommentReactionResult(
      likeCount: reaction == 'like' ? 5 : 4,
      dislikeCount: 1,
      reaction: reaction,
    );
  }

  @override
  Future<VideoSummary> video(String id) async => VideoSummary(
        id: id,
        title: id == 'first' ? '测试第一集' : '测试第二集',
        creator: '测试作者',
        description: '',
        category: null,
        poster: null,
        media: '/api/videos/$id/media',
      );

  @override
  Future<List<VideoEpisode>> episodes(String id) async => const [
        VideoEpisode(id: 'first', number: 1, title: '第一集'),
        VideoEpisode(id: 'second', number: 2, title: '第二集'),
      ];

  @override
  Future<VideoRenditions> renditions(String id) async => id == 'first'
      ? const VideoRenditions(paths: {
          1080: '/api/videos/first/media?quality=1080',
          360: '/api/videos/first/media?quality=360',
        })
      : const VideoRenditions();

  @override
  Future<PlaybackSource> playbackSource(String path) async {
    requestedPaths.add(path);
    if (provideSource) {
      return (
        url: Uri.parse('https://example.test$path'),
        headers: const <String, String>{},
      );
    }
    throw const ApiException('Test transport unavailable');
  }
}
