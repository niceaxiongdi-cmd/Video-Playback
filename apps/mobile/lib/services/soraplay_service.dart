import 'dart:io';
import 'package:dio/dio.dart';
import '../models/assistant.dart';
import '../core/api_client.dart';
import '../models/account.dart';
import '../models/auth.dart';
import '../models/favorite_folder.dart';
import '../models/inbox.dart';
import '../models/video_comment.dart';
import '../models/video_engagement.dart';
import '../models/video_summary.dart';
import '../models/video_playback.dart';

class SoraPlayService {
  const SoraPlayService(this._api);

  final ApiClient _api;
  static final _spring = <String, dynamic>{
    'id': 'spring-beyond',
    'title': '春之彼方',
    'creator': 'SoraPlay 影像',
    'description': '春风吹过堤岸，落樱飘进蔚蓝的天空。跟随镜头走进这支原创春日动画预告。',
    'category': '动画',
    'categorySlug': 'animation',
    'tags': ['春日', '原创动画', '治愈', '番剧'],
    'clip': '/media/sora-spring.webm',
    'cover': '/media/sora-hero.webp',
    'source': 'SoraPlay',
    'credit': 'SoraPlay 影像',
    'license': {'label': '原创'},
    'qualities': [
      for (final h in [360, 480, 720, 1080])
        {'height': h, 'src': '/media/sora-spring-${h}p.webm'}
    ],
  };

  String assetUrl(String path) => _api.resolve(path).toString();

  Map<String, String> posterHeaders(String path) => _api.posterHeaders(path);

  void close() => _api.close();

  bool get hasSession => _api.hasSession;

  Stream<AssistantEvent> watchYoho(
          String prompt, List<Map<String, String>> history,
          {required String conversationId, required CancelToken cancel}) =>
      _api.assistantEvents({
        'prompt': prompt,
        'history': history,
        'conversationId': conversationId,
      }, cancel: cancel).map(AssistantEvent.fromJson);

  Future<Map<String, dynamic>> aiUsage() async => Map<String, dynamic>.from(
      await _api.get('/api/ai/usage', query: {'days': '7'}) as Map);

  Future<String> knowledgeEntry(String title) async =>
      (await _api.get('/api/ai/knowledge', query: {'title': title})
          as Map)['text'] as String;

  Future<Map<String, dynamic>> mediaAnalysis(String id, String kind,
      {bool start = false}) async {
    if (!const ['transcript', 'summary', 'visual'].contains(kind)) {
      throw ArgumentError('Unknown analysis');
    }
    return Map<String, dynamic>.from((start
            ? await _api.post('/api/videos/${Uri.encodeComponent(id)}/$kind')
            : await _api.get('/api/videos/${Uri.encodeComponent(id)}/$kind'))
        as Map);
  }

  Future<Map<String, dynamic>> askVisual(String id, String question,
          {int? atMs}) async =>
      Map<String, dynamic>.from(await _api
          .post('/api/videos/${Uri.encodeComponent(id)}/visual/ask', data: {
        'question': question,
        if (atMs != null) 'atMs': atMs,
      }) as Map);

  Future<({String text, bool includeInHistory})> askYoho(
      String prompt, List<Map<String, String>> history,
      {String? conversationId}) async {
    final reply = await _api.post('/api/messages/yoho', data: {
      'prompt': prompt,
      'history': history,
      if (conversationId != null) 'conversationId': conversationId
    }) as Map;
    return (
      text: reply['text'] as String,
      includeInHistory: reply['mode'] == 'ai'
    );
  }

  Future<void> saveProgress(String id, int ms) async {
    if (!_api.hasSession) return;
    try {
      await _api.post('/api/videos/$id/progress', data: {'positionMs': ms});
    } on ApiException {
      // A progress sync failure must not interrupt playback.
    }
  }

  Future<bool> checkConnection() async {
    try {
      final body = await _api.get('/api/health/live');
      return body is Map && body['status'] == 'ok';
    } on ApiException {
      return false;
    }
  }

  Future<List<VideoSummary>> videos({String keyword = ''}) async {
    final body = await _api.get('/api/videos',
        query: keyword.isEmpty ? null : {'q': keyword});
    return (body as List)
        .cast<Map<String, dynamic>>()
        .map(VideoSummary.fromJson)
        .toList();
  }

  Future<List<VideoSummary>> openFilms() async {
    final body = await _api.get('/api/videos/open-films') as List;
    return body
        .cast<Map<String, dynamic>>()
        .map(VideoSummary.fromOpenFilm)
        .toList();
  }

  Future<({List<VideoSummary> items, int total})> searchVideos({
    String keyword = '',
    String? category,
    String sort = 'published',
    int page = 1,
  }) async {
    final body = await _api.get('/api/videos/search', query: {
      if (keyword.isNotEmpty) 'q': keyword,
      if (category != null) 'category': category,
      'sort': sort,
      'page': page.toString(),
    }) as Map<String, dynamic>;
    return (items: _videoList(body['items']), total: body['total'] as int);
  }

  Future<({List<SearchUser> items, int total})> searchUsers(
      String keyword, String match, int page) async {
    final data = await _api.get('/api/users/search', query: {
      'q': keyword,
      'page': '$page',
      'limit': '6',
      if (match.isNotEmpty) 'match': match,
    }) as Map;
    return (
      items:
          (data['items'] as List).map((u) => SearchUser.fromJson(u)).toList(),
      total: data['total'] as int
    );
  }

  Future<({SearchUser user, List<VideoSummary> videos})?> exactUser(
      String keyword) async {
    final data =
        await _api.get('/api/users/search/exact', query: {'q': keyword}) as Map;
    final match = data['match'];
    if (match == null) return null;
    return (
      user: SearchUser.fromJson(match['user']),
      videos: _videoList(match['videos'])
    );
  }

  Future<SearchUser> followUser(String uid, bool following) async =>
      SearchUser.fromJson(await _api
          .patch('/api/users/$uid/follow', data: {'following': following}));

  Future<({List<VideoSummary> items, int total})> searchCatalog(
      String query, Map<String, String> filters, int page) async {
    const size = 12;
    final words = query.toLowerCase().split(RegExp(r'\s+'));
    final films = await _api.get('/api/videos/open-films') as List;
    final catalog = <Map<String, dynamic>>[
      _spring,
      ...films.cast<Map<String, dynamic>>()
    ];
    final samples = catalog.where((film) {
      final tags = [
        if (film['id'] != 'spring-beyond') ...['影视', '开放影库'],
        ...film['tags'] as List
      ];
      final text = [
        film['title'],
        film['creator'],
        film['description'],
        film['category'],
        ...tags
      ].join(' ').toLowerCase();
      return words.every(text.contains) &&
          (!filters.containsKey('tag') || tags.contains(filters['tag'])) &&
          (!filters.containsKey('year') ||
              film['releasedAt'].toString().startsWith(filters['year']!)) &&
          (!filters.containsKey('category') ||
              film['categorySlug'] == filters['category']);
    }).toList();
    // Include enough earlier database rows to merge the built-in films across pages.
    final offset = (page - 1) * size;
    final skip = offset.clamp(0, samples.length);
    final data = await _api.get('/api/videos/search', query: {
      'q': query,
      ...filters,
      'offset': (offset - skip).toString(),
      'limit': (size + skip).toString()
    }) as Map;
    final rows = [
      ...(data['items'] as List).cast<Map<String, dynamic>>(),
      ...samples
    ];
    final key =
        const {'likes': 'likeCount', 'clicks': 'clickCount'}[filters['sort']];
    final order = filters['direction'] == 'asc' ? 1 : -1;
    String date(Map row) => row['publishedAt'] ?? row['releasedAt'] ?? '';
    rows.sort((a, b) {
      if (key != null) {
        final diff = (a[key] as int? ?? 0).compareTo(b[key] as int? ?? 0);
        if (diff != 0) return order * diff;
      }
      if (date(a).isEmpty != date(b).isEmpty) {
        return date(a).isEmpty ? 1 : -1;
      }
      return (key == null ? order : -1) * date(a).compareTo(date(b));
    });
    return (
      items: rows
          .skip(skip)
          .take(size)
          .map((row) => row.containsKey('clip')
              ? VideoSummary.fromOpenFilm(row)
              : VideoSummary.fromJson(row))
          .toList(),
      total: (data['total'] as int) + samples.length
    );
  }

  Future<List<VideoSummary>> recommendations(String id) async {
    final body =
        await _api.get('/api/videos/watch-recommendations', query: {'id': id})
            as Map<String, dynamic>;
    return [..._videoList(body['related']), ..._videoList(body['popular'])]
        .where((video) => video.id != id)
        .take(30)
        .toList();
  }

  String watchUrl(String id) {
    final base = _api.baseUrl;
    final web = base.port == 4000 ? base.replace(port: 3000) : base;
    return web.resolve('/watch/${Uri.encodeComponent(id)}').toString();
  }

  Future<VideoEngagement> engagement(String id) async =>
      VideoEngagement.fromJson(
          await _api.get('/api/videos/$id/engagement') as Map<String, dynamic>);

  Future<VideoEngagement> setLike(String id, bool liked) async =>
      VideoEngagement.fromJson(
          await _api.patch('/api/videos/$id/like', data: {'liked': liked})
              as Map<String, dynamic>);

  Future<VideoEngagement> registerShare(String id) async =>
      VideoEngagement.fromJson(
          await _api.post('/api/videos/$id/share') as Map<String, dynamic>);

  Future<List<FavoriteFolder>> favoriteFolders() async {
    final body = await _api.get('/api/favorite-folders') as List;
    return body
        .cast<Map<String, dynamic>>()
        .map(FavoriteFolder.fromJson)
        .toList(growable: false);
  }

  Future<FavoriteFolder> createFavoriteFolder(String name) async =>
      FavoriteFolder.fromJson(
          await _api.post('/api/favorite-folders', data: {'name': name})
              as Map<String, dynamic>);

  Future<void> setFavoriteFolderVideo(
          String folderId, String videoId, bool saved) =>
      _api.put('/api/favorite-folders/$folderId/videos',
          data: {'videoId': videoId, 'saved': saved});

  Future<VideoCommentPage> comments(String videoId,
          {int page = 1,
          String? parentId,
          int? limit,
          String sort = 'likes',
          String? conversation}) async =>
      VideoCommentPage.fromJson(
          await _api.get('/api/videos/$videoId/comments', query: {
        'page': '$page',
        if (limit != null) 'limit': '$limit',
        'sort': sort,
        if (conversation != null) 'conversation': conversation,
        if (parentId != null) 'parentId': parentId,
      }) as Map<String, dynamic>);

  Future<VideoComment> addComment(String videoId, String body,
          {String? parentId}) async =>
      VideoComment.fromJson(await _api.post('/api/videos/$videoId/comments',
              data: {'body': body, if (parentId != null) 'parentId': parentId})
          as Map<String, dynamic>);

  Future<({List<ChatPeer> items, bool hasMore})> mentionUsers(
      String query, int page) async {
    final data = await _api
        .get('/api/users/mentions', query: {'q': query, 'page': page});
    return (
      items: (data['items'] as List)
          .cast<Map<String, dynamic>>()
          .map(ChatPeer.fromJson)
          .toList(),
      hasMore: data['hasMore'] == true,
    );
  }

  Future<String?> assistantCommentStatus(String videoId, String id) async {
    final data = await _api.get('/api/videos/$videoId/comments/$id/assistant');
    return data['status'] as String?;
  }

  Future<CommentReactionResult> reactToComment(
          String videoId, String commentId, String? reaction) async =>
      CommentReactionResult.fromJson(await _api.patch(
          '/api/videos/$videoId/comments/$commentId/reaction',
          data: {'reaction': reaction}) as Map<String, dynamic>);

  Future<List<VideoSummary>> myVideos() async =>
      _videoList(await _api.get('/api/videos/mine'));

  Future<List<VideoSummary>> publicUploads(String uid, String name) async {
    final rows = await _api.get('/api/videos', query: {'q': name}) as List;
    return _videoList(rows.where((row) => row['creatorUid'] == uid).toList());
  }

  Future<SearchUser> profileByUid(String uid) async =>
      SearchUser.fromJson(await _api.get('/api/users/$uid'));

  Future<File> attachment(String id, Directory folder) =>
      _api.downloadMessage(id, folder);

  Future<void> sendAttachment(String uid, String kind, File file) async =>
      _api.uploadFile('/api/messages/conversations/$uid/attachment/$kind',
          bytes: file.openRead(),
          length: await file.length(),
          filename: 'chat.bin',
          contentType: 'application/octet-stream',
          onProgress: (_, __) {});

  Stream<String> messageEvents() => _api.messageEvents();

  Future<int> unreadMessages() async {
    final counts = await _api.get('/api/messages/unread') as Map;
    return (counts['direct'] as int) + (counts['reviews'] as int);
  }

  Future<VideoSummary> myVideo(String id) async => VideoSummary.fromJson(
      await _api.get('/api/videos/mine/$id') as Map<String, dynamic>);

  Future<String> saveVideoDraft({
    String? id,
    required String title,
    required String description,
    required String category,
  }) async {
    final data = <String, dynamic>{
      'title': title,
      'description': description,
      'category': category,
    };
    final result = (id == null
            ? await _api.post('/api/videos', data: data)
            : await _api.patch('/api/videos/$id', data: data))
        as Map<String, dynamic>;
    return result['id'] as String;
  }

  Future<void> uploadVideoSource(
    String id, {
    required Stream<List<int>> bytes,
    required int length,
    required String filename,
    required String contentType,
    required void Function(int sent, int total) onProgress,
  }) =>
      _api.uploadFile(
        '/api/videos/$id/source',
        bytes: bytes,
        length: length,
        filename: filename,
        contentType: contentType,
        onProgress: onProgress,
      );

  Future<void> uploadVideoPoster(
    String id, {
    required Stream<List<int>> bytes,
    required int length,
    required String filename,
    required String contentType,
  }) =>
      _api.uploadFile(
        '/api/videos/$id/poster',
        bytes: bytes,
        length: length,
        filename: filename,
        contentType: contentType,
      );

  Future<void> removeVideoPoster(String id) async {
    await _api.delete('/api/videos/$id/poster');
  }

  Future<({List<T> items, bool hasMore})> _inboxPage<T>(
    String path,
    T Function(Map<String, dynamic>) parse,
    int page,
  ) async {
    final body = await _api.get(path, query: {'page': page.toString()})
        as Map<String, dynamic>;
    final items = (body['items'] as List).cast<Map<String, dynamic>>();
    return (items: items.map(parse).toList(), hasMore: body['hasMore'] as bool);
  }

  Future<({List<InboxConversation> items, bool hasMore})> conversations(
          int page) =>
      _inboxPage(
          '/api/messages/conversations', InboxConversation.fromJson, page);

  Future<({List<DirectMessage> items, bool hasMore})> conversation(
          String uid, int page) =>
      _inboxPage(
          '/api/messages/conversations/$uid', DirectMessage.fromJson, page);

  Future<({List<ReviewNotice> items, bool hasMore})> reviewNotices(int page) =>
      _inboxPage('/api/messages/reviews', ReviewNotice.fromJson, page);

  Future<void> readConversation(String uid, String messageId) async {
    await _api.post('/api/messages/conversations/$uid/read/$messageId');
  }

  Future<void> readReviewNotice(String id) async {
    await _api.post('/api/messages/reviews/$id/read');
  }

  Future<DirectMessage> sendDirectMessage(String uid, String body) async =>
      DirectMessage.fromJson(await _api.sendDirectMessage(uid, body));

  Future<WebSocket> cinemaSocket(String id, HttpClient transport) =>
      _api.cinemaSocket(id, transport);

  Future<String> createCinema(String videoId, int position) async {
    final room = await _api.post('/api/cinema/rooms', data: {
      'videoId': videoId,
      'playback': {'playing': false, 'rate': 1, 'position': position / 1000}
    });
    return room['id'] as String;
  }

  Future<List<Map<String, dynamic>>> cinemaFriends(String id) async =>
      (await _api.get('/api/cinema/rooms/$id/friends') as List)
          .cast<Map<String, dynamic>>();

  Future<int> inviteFriend(String id, String uid) async {
    final result = await _api
        .post('/api/cinema/rooms/$id/invitations', data: {'uid': uid});
    return result['retryAfterMs'] as int;
  }

  Future<VideoSummary> invitedVideo(String roomId) async {
    final room =
        await _api.get('/api/cinema/rooms/$roomId') as Map<String, dynamic>;
    final id = room['videoId'] as String;
    if (id == 'spring-beyond') return VideoSummary.fromOpenFilm(_spring);
    if (id.startsWith('open-')) {
      return (await openFilms()).firstWhere((film) => film.id == id);
    }
    return video(id);
  }

  List<VideoSummary> _videoList(dynamic body) => (body as List)
      .cast<Map<String, dynamic>>()
      .map(VideoSummary.fromJson)
      .toList();

  Future<List<({String slug, String label})>> categories() async {
    final body = await _api.get('/api/categories') as List;
    return body.cast<Map<String, dynamic>>().map((category) {
      return (
        slug: category['slug'] as String,
        label: category['name'] as String
      );
    }).toList();
  }

  Future<VideoSummary> video(String id) async {
    if (id == 'spring-beyond') return VideoSummary.fromOpenFilm(_spring);
    if (id.startsWith('open-')) {
      final matches = (await openFilms()).where((film) => film.id == id);
      if (matches.isEmpty) throw const ApiException('该视频已不存在。');
      return matches.first;
    }
    return VideoSummary.fromJson(
        await _api.get('/api/videos/$id') as Map<String, dynamic>);
  }

  Future<List<VideoEpisode>> episodes(String id) async {
    final body = await _api.get('/api/videos/$id/episodes') as List;
    return body
        .cast<Map<String, dynamic>>()
        .map(VideoEpisode.fromJson)
        .toList();
  }

  Future<VideoRenditions> renditions(String id) async {
    final body =
        await _api.get('/api/videos/$id/qualities') as Map<String, dynamic>;
    return VideoRenditions.fromJson(body);
  }

  Future<PlaybackSource> playbackSource(String path) =>
      _api.playbackSource(path);

  Future<PlaybackSource> openFilmSource(String path) async {
    if (RegExp(r'^/media/sora-spring(?:-(?:360|480|720|1080)p)?\.webm$')
        .hasMatch(path)) {
      final base = _api.baseUrl;
      final web = base.port == 4000 ? base.replace(port: 3000) : base;
      return (url: web.resolve(path), headers: const <String, String>{});
    }
    final url = Uri.tryParse(path);
    if (url == null ||
        url.scheme != 'https' ||
        url.host != 'upload.wikimedia.org' ||
        url.userInfo.isNotEmpty ||
        url.port != 443 ||
        !url.path.startsWith('/wikipedia/commons/') ||
        !url.path.endsWith('.webm')) {
      throw const ApiException('开放影片的播放地址无效。');
    }
    return (url: url, headers: const <String, String>{});
  }

  Future<Account> login(String identifier, String password,
          {AuthChannel? channel}) =>
      _signIn('/api/auth/login', {
        'channel': (channel ??
                (identifier.contains('@')
                    ? AuthChannel.email
                    : AuthChannel.phone))
            .name,
        'identifier': identifier,
        'method': 'password',
        'password': password,
      });

  Future<Account> loginWithCode(String identifier, String code) =>
      _signIn('/api/auth/login', {
        'channel': AuthChannel.phone.name,
        'identifier': identifier,
        'method': 'code',
        'code': code,
      });

  Future<Account> register({
    required AuthChannel channel,
    required String identifier,
    required String displayName,
    required String password,
    required String code,
  }) =>
      _signIn('/api/auth/register', {
        'channel': channel.name,
        'identifier': identifier,
        'displayName': displayName,
        'password': password,
        'code': code,
      });

  Future<AuthCodeReceipt> requestAuthCode({
    required AuthChannel channel,
    required String identifier,
    required AuthCodePurpose purpose,
  }) async {
    final passwordReset = purpose == AuthCodePurpose.passwordReset;
    final data = await _api.post(
      passwordReset ? '/api/auth/password-reset/code' : '/api/auth/code',
      data: {
        'channel': channel.name,
        'identifier': identifier,
        if (!passwordReset) 'purpose': purpose.name,
      },
    ) as Map<String, dynamic>;
    return (
      retryAfterSeconds: data['retryAfterSeconds'] as int,
      consoleDelivery: data['delivery'] == 'console',
    );
  }

  Future<void> resetPassword({
    required AuthChannel channel,
    required String identifier,
    required String code,
    required String password,
  }) async {
    await _api.post('/api/auth/password-reset', data: {
      'channel': channel.name,
      'identifier': identifier,
      'code': code,
      'password': password,
    });
  }

  Future<Account> updateProfile({
    required String displayName,
    required String bio,
  }) async {
    final data = await _api.patch('/api/auth/me', data: {
      'displayName': displayName,
      'bio': bio,
    }) as Map<String, dynamic>;
    return Account.fromJson(data);
  }

  Future<Account?> currentAccount() async {
    final data = await _api.get('/api/auth/me') as Map<String, dynamic>;
    final user = data['user'] as Map<String, dynamic>?;
    return user == null ? null : Account.fromJson(user);
  }

  Future<Account> _signIn(String path, Map<String, dynamic> payload) async {
    final data = await _api.post(path, data: payload);
    final user = data is Map<String, dynamic> ? data['user'] ?? data : null;
    if (user is! Map<String, dynamic>) {
      throw const ApiException('登录服务未返回有效的账号资料，请稍后重试。');
    }
    return Account.fromJson(user);
  }

  Future<void> logout() async {
    await _api.post('/api/auth/logout');
    _api.clearSession();
  }
}

class SearchUser {
  const SearchUser(this.uid, this.name, this.avatar, this.followers,
      this.followed, this.bio);
  factory SearchUser.fromJson(Map json) => SearchUser(
      json['uid'],
      json['displayName'],
      json['avatarUrl'],
      json['followerCount'],
      json['followed'] ?? false,
      json['bio'] ?? '');
  final String uid, name, bio;
  final String? avatar;
  final int followers;
  final bool followed;
}
