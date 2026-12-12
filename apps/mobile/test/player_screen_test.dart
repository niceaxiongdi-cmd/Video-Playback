import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';
import 'package:soraplay_mobile/features/player/android_video_surface.dart';
import 'package:soraplay_mobile/features/player/player_screen.dart';
import 'package:soraplay_mobile/models/video_playback.dart';
import 'package:soraplay_mobile/models/video_summary.dart';
import 'package:soraplay_mobile/services/soraplay_service.dart';

void main() {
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

  @override
  Future<List<VideoSummary>> recommendations(String id) async => [];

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
