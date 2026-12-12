import 'package:soraplay_mobile/features/messages/messages_screen.dart';
import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:soraplay_mobile/core/api_client.dart';
import 'package:soraplay_mobile/main.dart';
import 'package:soraplay_mobile/models/account.dart';
import 'package:soraplay_mobile/models/inbox.dart';
import 'package:soraplay_mobile/providers/session_controller.dart';
import 'package:soraplay_mobile/router/app_shell.dart';
import 'package:soraplay_mobile/models/video_playback.dart';
import 'package:soraplay_mobile/models/video_summary.dart';
import 'package:soraplay_mobile/services/soraplay_service.dart';

void main() {
  testWidgets('Voice seconds remain visible while only the speaker animates',
      (tester) async {
    Widget voice(bool playing) => MaterialApp(
        home: Scaffold(body: VoiceIndicator(playing: playing, seconds: 3)));
    await tester.pumpWidget(voice(false));
    expect(find.byIcon(Icons.volume_up_rounded), findsOneWidget);
    await tester.pumpWidget(voice(true));
    expect(find.byIcon(Icons.volume_mute_rounded), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 350));
    expect(find.byIcon(Icons.volume_down_rounded), findsOneWidget);
    expect(find.text('3 秒'), findsOneWidget);
    await tester.pumpWidget(voice(false));
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.volume_up_rounded), findsOneWidget);
  });

  testWidgets('Push updates both badges, inbox and open conversation',
      (tester) async {
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    final service = _MessageService();
    final session = SessionController(service);
    addTearDown(service.close);
    addTearDown(session.dispose);
    addTearDown(service.events.close);
    await tester.pumpWidget(
        MaterialApp(home: AppShell(service: service, session: session)));
    await tester.pumpAndSettle();
    expect(service.events.hasListener, isFalse);
    session.value = const Account(
        uid: '1', name: '用户', bio: '', following: 0, followers: 0);
    await tester.pumpAndSettle();
    expect(service.events.hasListener, isTrue);
    service.receive();
    await tester.pumpAndSettle();
    for (final parent in [AppBar, NavigationBar]) {
      expect(find.descendant(of: find.byType(parent), matching: find.text('1')),
          findsWidgets);
    }
    await tester.tap(find.byTooltip('查看消息'));
    await tester.pumpAndSettle();
    expect(find.text('消息1'), findsOneWidget);
    service.receive();
    await tester.pumpAndSettle();
    expect(find.text('消息2'), findsOneWidget);
    expect(find.byIcon(Icons.circle), findsOneWidget);
    await tester.tap(find.text('消息2'));
    await tester.pumpAndSettle();
    expect(service.count, 0);
    service.receive();
    await tester.pumpAndSettle();
    expect(find.text('消息3'), findsOneWidget);
    expect(service.count, 0);
    expect(find.byType(CircleAvatar), findsWidgets);
    await tester.tap(find.byTooltip('更多功能'));
    await tester.pumpAndSettle();
    for (final label in ['图片', '视频', '位置']) {
      expect(find.text(label), findsOneWidget);
    }
    await tester.tap(find.byTooltip('语音输入'));
    await tester.pumpAndSettle();
    expect(find.text('按住说话'), findsOneWidget);
    await tester.longPress(find.text('消息3'));
    await tester.pumpAndSettle();
    expect(find.text('转发'), findsOneWidget);
    expect(find.text('复制'), findsOneWidget);
    await tester.tapAt(const Offset(4, 4));
    await tester.pumpAndSettle();
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.circle), findsNothing);
    await tester.tap(find.text('首页'));
    await tester.pumpAndSettle();
    service.receive();
    await tester.pumpAndSettle();
    service.count = 0;
    service.events.add('direct-messages-read');
    await tester.pumpAndSettle();
    expect(find.text('1'), findsNothing);
    session.value = null;
    await tester.pumpAndSettle();
    expect(service.events.hasListener, isFalse);
  });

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

  testWidgets('Search from Discover matches UID fragments on a narrow screen',
      (tester) async {
    tester.view.physicalSize = const Size(360, 760);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final service = _TestService();
    addTearDown(service.close);
    await tester.pumpWidget(SoraPlayApp(service: service));
    await tester.pumpAndSettle();
    await tester.tap(find.text('发现'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('搜索视频、昵称或 UID'));
    await tester.pumpAndSettle();
    expect(find.text('发现'), findsNothing);
    await tester.enterText(find.byType(TextField), '1');
    await tester.tap(find.text('用户'));
    await tester.pumpAndSettle();
    expect(service.keyword, '1');
    expect(find.textContaining('UID 000000011'), findsOneWidget);
    await tester.tap(find.text('筛选'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('仅 UID'));
    await tester.pumpAndSettle();
    expect(service.match, 'uid');
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('发现'), findsWidgets);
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

    await tester.tap(find.text('搜索视频、昵称或 UID'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '测试');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();

    expect(service.keyword, '测试');
    await tester.tap(find.text('筛选'));
    await tester.pumpAndSettle();

    final year = DateTime.now().toUtc().add(const Duration(hours: 8)).year;
    expect(tester.getCenter(find.text('全部年份')).dy,
        tester.getCenter(find.text((year - 9).toString())).dy);
    await tester.drag(find.text('全部年份'), const Offset(-850, 0));
    await tester.pumpAndSettle();
    expect(find.text((year - 9).toString()).hitTestable(), findsOneWidget);
    await tester.tap(find.widgetWithText(ChoiceChip, '动漫'));
    await tester.pumpAndSettle();
    expect(service.category, 'animation');
    await tester.tap(find.text('筛选'));
    await tester.pumpAndSettle();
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
  @override
  Stream<String> messageEvents() => StreamController<String>().stream;

  @override
  Future<int> unreadMessages() async => 0;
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

  String match = '';
  @override
  Future<({List<SearchUser> items, int total})> searchUsers(
      String keyword, String match, int page) async {
    this.match = match;
    this.keyword = keyword;
    return (
      items: [const SearchUser('000000011', 'Test', null, 3, false, '')],
      total: 1
    );
  }

  @override
  Future<({SearchUser user, List<VideoSummary> videos})?> exactUser(
          String keyword) async =>
      null;
  @override
  Future<({List<VideoSummary> items, int total})> searchCatalog(
          String query, Map<String, String> filters, int page) =>
      searchVideos(keyword: query, category: filters['category'], page: page);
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

class _MessageService extends _TestService {
  final events = StreamController<String>.broadcast();
  int count = 0;
  int number = 0;
  void receive() {
    number++;
    count++;
    events.add('message');
  }

  DirectMessage get latest => DirectMessage(
      id: '$number',
      senderUid: '2',
      body: '消息$number',
      timestamp: DateTime(2026));

  @override
  Stream<String> messageEvents() => events.stream;

  @override
  Future<int> unreadMessages() async => count;

  @override
  Future<({List<InboxConversation> items, bool hasMore})> conversations(
          int page) async =>
      (
        items: [
          InboxConversation(
              peer: const ChatPeer(uid: '2', name: '朋友'),
              latest: latest,
              unread: count)
        ],
        hasMore: false
      );

  @override
  Future<({List<DirectMessage> items, bool hasMore})> conversation(
          String uid, int page) async =>
      (items: [latest], hasMore: false);

  @override
  Future<void> readConversation(String uid, String messageId) async {
    if (messageId == latest.id) count = 0;
  }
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
