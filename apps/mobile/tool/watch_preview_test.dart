// 本地视觉预览：把播放页渲染成 PNG，便于人工核对排版。
// 运行：flutter test --update-goldens tool/watch_preview_test.dart
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';
import 'package:soraplay_mobile/core/app_theme.dart';
import 'package:soraplay_mobile/features/player/player_screen.dart';
import 'package:soraplay_mobile/models/favorite_folder.dart';
import 'package:soraplay_mobile/models/video_comment.dart';
import 'package:soraplay_mobile/models/video_engagement.dart';
import 'package:soraplay_mobile/models/video_playback.dart';
import 'package:soraplay_mobile/models/video_summary.dart';
import 'package:soraplay_mobile/services/soraplay_service.dart';

Future<void> _loadFonts() async {
  Future<FontLoader> register(String family, List<String> files) async {
    final loader = FontLoader(family);
    for (final path in files) {
      final file = File(path);
      if (!file.existsSync()) continue;
      final bytes = file.readAsBytesSync();
      loader.addFont(
          Future.value(ByteData.view(Uint8List.fromList(bytes).buffer)));
    }
    await loader.load();
    return loader;
  }

  const cjk = ['C:/Windows/Fonts/Deng.ttf', 'C:/Windows/Fonts/Dengb.ttf'];
  for (final family in ['PreviewCJK', 'Roboto', 'FlutterTest', '.SF UI Text']) {
    await register(family, cjk);
  }
  await register('MaterialIcons',
      ['D:/flutter/bin/cache/artifacts/material_fonts/materialicons-regular.otf']);
}

void main() {
  testWidgets('watch page preview', (tester) async {
    await _loadFonts();
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    tester.view.physicalSize = const Size(412, 915);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final service = _PreviewService();
    addTearDown(service.close);
    final theme = soraPlayTheme.copyWith(
      textTheme: soraPlayTheme.textTheme.apply(fontFamily: 'PreviewCJK'),
      appBarTheme: soraPlayTheme.appBarTheme.copyWith(
        titleTextStyle: const TextStyle(
            fontFamily: 'PreviewCJK',
            fontSize: 21,
            color: soraInk,
            fontWeight: FontWeight.w800),
      ),
      tabBarTheme: const TabBarTheme(
        labelStyle: TextStyle(
            fontFamily: 'PreviewCJK', fontSize: 15, fontWeight: FontWeight.w800),
        unselectedLabelStyle: TextStyle(
            fontFamily: 'PreviewCJK', fontSize: 15, fontWeight: FontWeight.w600),
      ),
    );
    await tester.pumpWidget(MaterialApp(
      theme: theme,
      debugShowCheckedModeBanner: false,
      home: PlayerScreen(video: service.mainVideo, service: service),
    ));
    await tester.pumpAndSettle();

    await expectLater(
        find.byType(MaterialApp), matchesGoldenFile('preview/details.png'));

    await tester.tap(find.text('评论 32'));
    await tester.pumpAndSettle();
    await expectLater(
        find.byType(MaterialApp), matchesGoldenFile('preview/comments.png'));

    await tester.tap(find.text('查看回复').first);
    await tester.pumpAndSettle();
    await expectLater(
        find.byType(MaterialApp), matchesGoldenFile('preview/replies.png'));

    await tester.tap(find.text('评论').last);
    await tester.pumpAndSettle();
    await expectLater(
        find.byType(MaterialApp), matchesGoldenFile('preview/reply-mode.png'));

    await tester.tap(find.text('详情'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('已收藏'));
    await tester.pumpAndSettle();
    await expectLater(
        find.byType(MaterialApp), matchesGoldenFile('preview/favorites.png'));
    debugDefaultTargetPlatformOverride = null;
  });
}

class _PreviewService extends SoraPlayService {
  _PreviewService() : super(ApiClient(Uri.parse('https://example.test')));

  final mainVideo = const VideoSummary(
    id: 'hero-truck',
    title: '黄仁勋大战奥特曼',
    creator: 'xxx7',
    description: '快来看我的第一个视频吧～',
    category: '生活',
    poster: null,
    media: '/api/videos/hero-truck/media',
  );

  @override
  Future<VideoSummary> video(String id) async => mainVideo;

  @override
  Future<VideoEngagement> engagement(String id) async =>
      const VideoEngagement(
        liked: true,
        likeCount: 1,
        favoriteCount: 3,
        shareCount: 5,
        favorited: true,
      );

  @override
  Future<List<FavoriteFolder>> favoriteFolders() async => const [
        FavoriteFolder(
            id: 'f1', name: '默认收藏夹', videoIds: ['hero-truck', 'clip-2']),
        FavoriteFolder(id: 'f2', name: '拍得好的片子', videoIds: ['clip-3']),
        FavoriteFolder(id: 'f3', name: '深夜不困', videoIds: []),
      ];

  @override
  Future<VideoCommentPage> comments(String videoId,
      {int page = 1, String? parentId, int? limit}) async {
    if (parentId != null) {
      return VideoCommentPage(
        items: [
          VideoComment(
            id: 'r1',
            parentId: parentId,
            body: '同感，卡车的镜头调度很克制。',
            authorId: 'u4',
            authorName: '小满',
            createdAt: DateTime.now().subtract(const Duration(minutes: 40)),
            likeCount: 3,
            replyCount: 0,
          ),
          VideoComment(
            id: 'r2',
            parentId: parentId,
            body: '配乐是《City Lights》，网易云能搜到。',
            authorId: 'u5',
            authorName: '南风',
            createdAt: DateTime.now().subtract(const Duration(minutes: 18)),
            likeCount: 1,
          ),
        ],
        page: 1,
        pageSize: 20,
        total: 2,
        commentCount: 32,
      );
    }
    return VideoCommentPage(
      items: [
          VideoComment(
            id: 'c1',
            parentId: null,
            body: '这台卡车的视角太有生活气息了，剪得也顺。',
            authorId: 'u1',
            authorName: '阿岚',
            createdAt: DateTime.now().subtract(const Duration(hours: 2)),
            likeCount: 12,
            dislikeCount: 1,
            reaction: 'like',
            replyCount: 2,
          ),
          VideoComment(
            id: 'c2',
            parentId: null,
            body: '黄仁勋大战奥特曼？标题党但好看，先关注了。',
            authorId: 'u2',
            authorName: '木木',
            createdAt: DateTime.now().subtract(const Duration(hours: 9)),
            likeCount: 4,
            replyCount: 1,
          ),
          VideoComment(
            id: 'c3',
            parentId: null,
            body: '背景音乐叫什么名字，找了半天没找到。',
            authorId: 'u3',
            authorName: '青梅煮酒',
            createdAt: DateTime.now().subtract(const Duration(days: 2)),
            likeCount: 2,
            dislikeCount: 3,
            reaction: 'dislike',
          ),
        ],
        page: 1,
        pageSize: 10,
        total: 32,
        commentCount: 32,
      );
  }

  @override
  Future<List<VideoSummary>> recommendations(String id) async => [
        for (var index = 0; index < 30; index++)
          VideoSummary(
            id: 'clip-$index',
            title: _titles[index % _titles.length],
            creator: _creators[index % _creators.length],
            description: '',
            category: '生活',
            poster: null,
            media: null,
          ),
      ];

  static const _titles = [
    '美国国家档案馆收录的 NASA 影像',
    '月球旅行记（A Trip to the Moon）',
    'yoh',
    '姆巴佩鬼神跑位',
    '放手一搏（Wing It!）',
    '充电（Charge）',
    '咖啡快跑（Coffee Run）',
    '雨中送外卖的一天',
  ];
  static const _creators = [
    'NASA',
    'Georges Méliès',
    'yoho',
    'Nemo7',
    'Blender Studio',
    'SoraPlay 影像',
  ];

  @override
  Future<List<VideoEpisode>> episodes(String id) async => const [];
}
