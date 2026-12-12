import '../core/api_client.dart';
import '../models/account.dart';
import '../models/auth.dart';
import '../models/inbox.dart';
import '../models/video_summary.dart';
import '../models/video_playback.dart';

class SoraPlayService {
  const SoraPlayService(this._api);

  final ApiClient _api;

  String assetUrl(String path) => _api.resolve(path).toString();

  void close() => _api.close();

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

  Future<List<VideoSummary>> recommendations(String id) async {
    final body =
        await _api.get('/api/videos/watch-recommendations', query: {'id': id})
            as Map<String, dynamic>;
    return [..._videoList(body['related']), ..._videoList(body['popular'])]
        .where((video) => video.id != id)
        .take(30)
        .toList();
  }

  Future<List<VideoSummary>> myVideos() async =>
      _videoList(await _api.get('/api/videos/mine'));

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
      _api.uploadVideo(
        '/api/videos/$id/source',
        bytes: bytes,
        length: length,
        filename: filename,
        contentType: contentType,
        onProgress: onProgress,
      );

  Future<void> submitVideo(String id) async {
    await _api.post('/api/videos/$id/submit');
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

  Future<VideoSummary> invitedVideo(String roomId) async {
    final room =
        await _api.get('/api/cinema/rooms/$roomId') as Map<String, dynamic>;
    return video(room['videoId'] as String);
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

  Future<VideoSummary> video(String id) async => VideoSummary.fromJson(
        await _api.get('/api/videos/$id') as Map<String, dynamic>,
      );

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
