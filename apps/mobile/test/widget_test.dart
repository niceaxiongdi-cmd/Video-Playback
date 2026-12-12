import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';
import 'package:soraplay_mobile/main.dart';
import 'package:soraplay_mobile/models/video_playback.dart';
import 'package:soraplay_mobile/models/video_summary.dart';
import 'package:soraplay_mobile/services/soraplay_service.dart';

void main() {
  testWidgets('Shows the SoraPlay feed and opens sign-in from Messages',
      (tester) async {
    final service = _TestService();
    addTearDown(service.close);
    await tester.pumpWidget(SoraPlayApp(service: service));
    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    await tester.pumpAndSettle();

    expect(
        find.descendant(
            of: find.byType(AppBar), matching: find.text('SoraPlay')),
        findsOneWidget);
    expect(find.text('测试视频'), findsOneWidget);
    expect(find.byType(NavigationDestination), findsNWidgets(5));

    await tester.tap(find.text('消息'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('登录查看消息'));
    await tester.pumpAndSettle();

    expect(find.text('登录 SoraPlay'), findsOneWidget);
    expect(find.text('手机号'), findsOneWidget);
  });

  testWidgets('Opens search from Home and applies a server category filter',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final service = _TestService();
    addTearDown(service.close);
    await tester.pumpWidget(SoraPlayApp(service: service));
    await tester.pumpAndSettle();

    await tester.tap(find.text('搜索视频、作者或分区'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '测试');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();

    expect(service.keyword, '测试');
    expect(find.text('搜索结果'), findsOneWidget);

    await tester.tap(find.widgetWithText(ChoiceChip, '动画'));
    await tester.pumpAndSettle();
    expect(service.category, 'animation');
    expect(find.text('测试视频'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Shows the shared open film after uploaded videos and opens it',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final service = _TestService(films: [_openFilm]);
    addTearDown(service.close);
    await tester.pumpWidget(SoraPlayApp(service: service));
    await tester.pumpAndSettle();

    expect(find.text('热门推荐'), findsOneWidget);
    expect(find.text('测试视频'), findsOneWidget);
    expect(find.text(_openFilm.title), findsOneWidget);
    await _tap(tester, _openFilm.title);
    expect(service.openFilmRequest, _openFilm.media);
    expect(find.text('影片来源和许可'), findsOneWidget);
    await tester.tap(find.byTooltip('清晰度'));
    await tester.pumpAndSettle();
    expect(find.text('480p'), findsOneWidget);
  });

  testWidgets('Dismisses pull-to-refresh even if the feed request hangs',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final service = _TestService();
    addTearDown(service.close);
    await tester.pumpWidget(SoraPlayApp(service: service));
    await tester.pumpAndSettle();

    service.nextVideos = Completer<List<VideoSummary>>().future;
    tester.state<RefreshIndicatorState>(find.byType(RefreshIndicator)).show();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 220));
    await tester.pump();
    expect(find.byType(RefreshProgressIndicator), findsOneWidget);
    expect(find.text('测试视频'), findsOneWidget);

    await tester.pump(const Duration(seconds: 13));
    await tester.pumpAndSettle();
    expect(find.byType(RefreshProgressIndicator), findsNothing);
    expect(find.text('视频列表加载超时，请重试。'), findsOneWidget);

    service.nextVideos = null;
    await _tap(tester, '重试');
    expect(find.text('测试视频'), findsOneWidget);
  });

  testWidgets('Switches modes, sends an SMS, and signs in with its code',
      (tester) async {
    final requests = <RequestOptions>[];
    await _openAccount(tester, requests);
    await _enter(tester, '手机号', '13800000011');
    await _enter(tester, '密码', 'fixture-pass');
    await _tap(tester, '验证码登录');
    expect(find.text('13800000011'), findsNothing);
    expect(find.text('密码'), findsNothing);

    await _enter(tester, '手机号', '13800000012');
    await _tap(tester, '发送验证码');
    expect(requests.single.uri.path, '/api/auth/code');
    expect(requests.single.data, {
      'channel': 'phone',
      'identifier': '+8613800000012',
      'purpose': 'login',
    });
    expect(find.textContaining('秒后重发'), findsOneWidget);

    await _enter(tester, '短信验证码', '123456');
    await _tap(tester, '登录');
    expect(requests.last.uri.path, '/api/auth/login');
    expect(requests.last.data, {
      'channel': 'phone',
      'identifier': '+8613800000012',
      'method': 'code',
      'code': '123456',
    });
    expect(find.widgetWithText(AlertDialog, '登录成功'), findsOneWidget);
    await _tap(tester, '确定');
    expect(find.text('UID 000000023'), findsOneWidget);
  });

  testWidgets('Opens a failure dialog for invalid input and rejected login',
      (tester) async {
    final requests = <RequestOptions>[];
    await _openAccount(tester, requests, rejectLogin: true);
    await _tap(tester, '登录');
    expect(find.widgetWithText(AlertDialog, '登录失败'), findsOneWidget);
    expect(requests, isEmpty);
    await _tap(tester, '确定');
    await _enter(tester, '手机号', '13800000012');
    await _enter(tester, '密码', 'fixture-pass');
    await _tap(tester, '登录');
    expect(requests.single.uri.path, '/api/auth/login');
    expect(find.widgetWithText(AlertDialog, '登录失败'), findsOneWidget);
    expect(find.widgetWithText(AlertDialog, '账号或密码错误。'), findsOneWidget);
  });

  testWidgets('Registers by email and saves the account profile',
      (tester) async {
    final requests = <RequestOptions>[];
    await _openAccount(tester, requests);
    await _tap(tester, '注册账号');
    await _tap(tester, '邮箱');
    await _enter(tester, '昵称', '测试用户');
    await _enter(tester, '邮箱', 'Mobile@example.test');
    await _tap(tester, '发送验证码');
    expect(requests.last.data, {
      'channel': 'email',
      'identifier': 'mobile@example.test',
      'purpose': 'register',
    });
    await _enter(tester, '邮箱验证码', '123456');
    await _enter(tester, '密码', 'fixture-pass');
    await _enter(tester, '确认密码', 'fixture-pass');
    final register = find.widgetWithText(FilledButton, '注册');
    await tester.ensureVisible(register);
    await tester.tap(register);
    await tester.pumpAndSettle();
    expect(requests.last.uri.path, '/api/auth/register');
    expect(requests.last.data['displayName'], '测试用户');
    expect(find.text('UID 000000023'), findsOneWidget);

    await _tap(tester, '修改资料');
    await _enter(tester, '昵称', '更新后的昵称');
    await _enter(tester, '个性签名', 'Flutter 联调测试');
    await _tap(tester, '保存');
    expect(requests.last.uri.path, '/api/auth/me');
    expect(requests.last.method, 'PATCH');
    expect(requests.last.data, {
      'displayName': '更新后的昵称',
      'bio': 'Flutter 联调测试',
    });
    expect(find.text('更新后的昵称'), findsOneWidget);
    expect(find.text('Flutter 联调测试'), findsOneWidget);

    final profileRefresh = find.ancestor(
      of: find.text('更新后的昵称'),
      matching: find.byType(RefreshIndicator),
    );
    tester.state<RefreshIndicatorState>(profileRefresh).show();
    await tester.pumpAndSettle();
    expect(requests.last.uri.path, '/api/auth/me');
    expect(requests.last.method, 'GET');
    expect(find.text('测试用户'), findsOneWidget);
  });

  testWidgets('Resets by the selected email channel and returns to login',
      (tester) async {
    final requests = <RequestOptions>[];
    await _openAccount(tester, requests);
    await _tap(tester, '邮箱密码');
    await _enter(tester, '邮箱', 'mobile@example.test');
    await _tap(tester, '找回密码');
    await _tap(tester, '发送验证码');
    expect(requests.last.uri.path, '/api/auth/password-reset/code');
    expect(requests.last.data, {
      'channel': 'email',
      'identifier': 'mobile@example.test',
    });
    await _enter(tester, '邮箱验证码', '123456');
    await _enter(tester, '新密码', 'new-fixture-pass');
    await _enter(tester, '确认密码', 'new-fixture-pass');
    await _tap(tester, '重置密码');
    expect(requests.last.uri.path, '/api/auth/password-reset');
    expect(requests.last.data, {
      'channel': 'email',
      'identifier': 'mobile@example.test',
      'code': '123456',
      'password': 'new-fixture-pass',
    });
    expect(find.text('密码已重置，请用新密码登录。'), findsOneWidget);
    expect(find.text('登录 SoraPlay'), findsOneWidget);
    expect(find.text('mobile@example.test'), findsOneWidget);
  });
}

Future<void> _openAccount(WidgetTester tester, List<RequestOptions> requests,
    {bool rejectLogin = false}) async {
  tester.view.physicalSize = const Size(390, 844);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final dio = Dio()
    ..interceptors.add(InterceptorsWrapper(onRequest: (request, handler) {
      requests.add(request);
      if (rejectLogin && request.uri.path == '/api/auth/login') {
        handler.resolve(Response<dynamic>(
          requestOptions: request,
          statusCode: 401,
          data: {'message': '账号或密码错误。'},
        ));
        return;
      }
      final isCode = request.uri.path.endsWith('/code');
      final isReset = request.uri.path.endsWith('/password-reset');
      final account = {
        'uid': '000000023',
        'displayName': request.data?['displayName'] ?? '测试用户',
        'bio': request.data?['bio'] ?? '',
        'followingCount': 0,
        'followerCount': 0,
      };
      handler.resolve(Response<dynamic>(
        requestOptions: request,
        statusCode: isReset ? 204 : 200,
        data: isCode
            ? {'retryAfterSeconds': 60, 'delivery': 'provider'}
            : isReset
                ? null
                : request.method == 'GET'
                    ? {'user': account}
                    : account,
      ));
    }));
  final service = _TestService(dio: dio);
  addTearDown(service.close);
  await tester.pumpWidget(SoraPlayApp(service: service));
  await tester.pumpAndSettle();
  await _tap(tester, '我的');
}

Future<void> _tap(WidgetTester tester, String label) async {
  final target = find.text(label);
  await tester.ensureVisible(target);
  await tester.tap(target);
  await tester.pumpAndSettle();
}

Future<void> _enter(WidgetTester tester, String label, String value) async {
  final field = find.widgetWithText(TextFormField, label);
  await tester.ensureVisible(field);
  await tester.enterText(field, value);
  await tester.pumpAndSettle();
}

class _TestService extends SoraPlayService {
  _TestService({Dio? dio, this.films = const []})
      : super(ApiClient(Uri.parse('https://example.test'), dio: dio));

  final List<VideoSummary> films;
  Future<List<VideoSummary>>? nextVideos;
  String? openFilmRequest;

  @override
  Future<List<VideoSummary>> openFilms() async => films;

  @override
  Future<PlaybackSource> openFilmSource(String path) async {
    openFilmRequest = path;
    throw const ApiException('测试播放器');
  }

  @override
  Future<bool> checkConnection() async => true;

  String? keyword;
  String? category;

  @override
  Future<List<({String slug, String label})>> categories() async =>
      [(slug: 'animation', label: '动画')];

  @override
  Future<({List<VideoSummary> items, int total})> searchVideos({
    String keyword = '',
    String? category,
    String sort = 'published',
    int page = 1,
  }) async {
    this.keyword = keyword;
    this.category = category;
    return (items: await videos(), total: 1);
  }

  @override
  Future<List<VideoSummary>> videos({String keyword = ''}) async =>
      nextVideos ??
      [
        const VideoSummary(
          id: 'test',
          title: '测试视频',
          creator: 'SoraPlay',
          description: '',
          category: null,
          poster: null,
        ),
      ];
}

const _openFilm = VideoSummary(
  id: 'open-spring',
  title: '春（Spring）',
  creator: 'Blender Foundation',
  description: '开放影片测试',
  category: 'animation',
  poster: null,
  media: 'https://upload.wikimedia.org/wikipedia/commons/test.480p.webm',
  openFilm: OpenFilmInfo(
    renditions: VideoRenditions(paths: {
      480: 'https://upload.wikimedia.org/wikipedia/commons/test.480p.webm',
    }),
    credit: 'Blender Foundation',
    source: 'https://commons.wikimedia.org/',
    license: 'CC BY',
    licenseUrl: null,
  ),
);
