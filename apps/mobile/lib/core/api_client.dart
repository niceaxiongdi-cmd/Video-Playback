import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

class ApiClient {
  ApiClient(this.baseUrl, {Dio? dio})
      : _dio = dio ??
            Dio(BaseOptions(
              connectTimeout: const Duration(seconds: 4),
              receiveTimeout: const Duration(seconds: 8),
              sendTimeout: const Duration(seconds: 8),
              followRedirects: false,
            ));

  factory ApiClient.fromEnvironment() {
    const configured = String.fromEnvironment('SORAPLAY_API_URL');
    final fallback = kDebugMode && Platform.isAndroid
        ? 'http://10.0.2.2:4000'
        : 'http://127.0.0.1:4000';
    return ApiClient(
        Uri.tryParse(configured.isEmpty ? fallback : configured) ?? Uri());
  }

  final Uri baseUrl;
  final Dio _dio;
  final _cookies = <String, Cookie>{};
  Future<bool>? _refresh;

  Uri resolve(String path) => baseUrl.resolve(path);

  Map<String, String> posterHeaders(String path) {
    final url = resolve(path);
    return {
      if (url.hasAuthority &&
          url.origin == baseUrl.origin &&
          RegExp(r'^/api/videos/[^/]+/poster$').hasMatch(url.path) &&
          _sessionCookieHeader.isNotEmpty)
        'Cookie': _sessionCookieHeader,
    };
  }

  void clearSession() => _cookies.clear();

  void close() => _dio.close(force: true);

  Future<dynamic> get(String path, {Map<String, dynamic>? query}) =>
      _request('GET', path, query: query);

  Future<dynamic> post(String path, {Map<String, dynamic>? data}) =>
      _request('POST', path, data: data);

  Future<dynamic> patch(String path, {required Map<String, dynamic> data}) =>
      _request('PATCH', path, data: data);

  Future<dynamic> put(String path, {Map<String, dynamic>? data}) =>
      _request('PUT', path, data: data);

  Future<dynamic> delete(String path) => _request('DELETE', path);

  Future<void> uploadFile(
    String path, {
    required Stream<List<int>> bytes,
    required int length,
    required String filename,
    required String contentType,
    void Function(int sent, int total)? onProgress,
  }) async {
    await get('/api/auth/me');
    final response = await _send(
      'PUT',
      path,
      data: bytes,
      headers: {
        Headers.contentTypeHeader: contentType,
        Headers.contentLengthHeader: length,
        'X-File-Name': Uri.encodeComponent(filename),
      },
      onSendProgress: onProgress,
      upload: true,
    );
    _bodyOrError(response);
  }

  Future<File> downloadMessage(String id, Directory folder) async {
    final path = '/api/messages/attachment/${Uri.encodeComponent(id)}';
    final response = await _send('GET', path, binary: true, upload: true);
    final body = response.data as ResponseBody;
    if (response.statusCode != 200) {
      await body.stream.listen(null).cancel();
      throw const ApiException('附件暂时无法下载，请重试。');
    }
    final file = await File(
            '${folder.path}${Platform.pathSeparator}${Uri.encodeComponent(id)}.bin')
        .create();
    try {
      await body.stream.cast<List<int>>().pipe(file.openWrite());
      return file;
    } catch (_) {
      if (await file.exists()) {
        await file.delete();
      }
      throw const ApiException('附件下载失败。');
    }
  }

  Future<WebSocket> cinemaSocket(String roomId, HttpClient transport) =>
      _openMessageSocket(transport, roomId: roomId);

  Future<WebSocket> _openMessageSocket(HttpClient transport,
      {String? roomId}) async {
    await get('/api/auth/me');
    final cookie = _sessionCookieHeader;
    if (cookie.isEmpty) throw const ApiException('请重新登录后查看消息。');
    final endpoint = resolve(roomId == null
            ? '/api/messages/socket'
            : '/api/cinema/socket?room=${Uri.encodeQueryComponent(roomId)}')
        .replace(
      scheme: baseUrl.scheme == 'https' ? 'wss' : 'ws',
    );
    return WebSocket.connect(
      endpoint.toString(),
      headers: {'Origin': baseUrl.origin, 'Cookie': cookie},
      customClient: transport,
    ).timeout(const Duration(seconds: 8));
  }

  Stream<String> messageEvents() {
    final transport = HttpClient()
      ..connectionTimeout = const Duration(seconds: 6);
    WebSocket? socket;
    late final StreamController<String> events;
    Future<void> connect() async {
      try {
        final connection = await _openMessageSocket(transport);
        if (!events.hasListener) {
          await connection.close();
          return;
        }
        socket = connection;
        connection.pingInterval = const Duration(seconds: 20);
        events.add('connected');
        await for (final packet in connection) {
          if (packet is! String) continue;
          final event = jsonDecode(packet);
          if (event is Map && event['type'] is String) {
            events.add(event['type'] as String);
          }
        }
      } catch (_) {
        // The inbox reconnects after either a failed handshake or a closed socket.
      } finally {
        transport.close(force: true);
        await events.close();
      }
    }

    events = StreamController<String>(
      onListen: connect,
      onCancel: () {
        socket?.close();
        transport.close(force: true);
      },
    );
    return events.stream;
  }

  Future<Map<String, dynamic>> sendDirectMessage(
      String uid, String body) async {
    final transport = HttpClient()
      ..connectionTimeout = const Duration(seconds: 6);
    WebSocket? socket;
    final requestId = DateTime.now().microsecondsSinceEpoch.toString();
    try {
      socket = await _openMessageSocket(transport);
      socket.add(jsonEncode({
        'type': 'send',
        'uid': uid,
        'body': body,
        'requestId': requestId,
      }));
      final event = await socket
          .where((packet) => packet is String)
          .map((packet) => jsonDecode(packet as String) as Map<String, dynamic>)
          .firstWhere((event) => event['requestId'] == requestId)
          .timeout(const Duration(seconds: 10));
      if (event['type'] == 'message') {
        return event['message'] as Map<String, dynamic>;
      }
      throw ApiException(event['message'] as String? ?? '消息发送失败。');
    } on ApiException {
      rethrow;
    } catch (_) {
      throw const ApiException('暂时无法确认发送结果，请刷新会话。');
    } finally {
      socket?.close();
      transport.close(force: true);
    }
  }

  Future<({Uri url, Map<String, String> headers})> playbackSource(
    String path,
  ) async {
    final url = resolve(path);
    if (!baseUrl.hasAuthority ||
        baseUrl.host.isEmpty ||
        !url.hasAuthority ||
        url.scheme != baseUrl.scheme ||
        (url.scheme != 'http' && url.scheme != 'https') ||
        url.origin != baseUrl.origin ||
        !RegExp(r'^/api/videos/[^/]+/media$').hasMatch(url.path)) {
      throw const ApiException('无效的视频地址。');
    }
    if (_sessionCookieHeader.isNotEmpty) {
      try {
        await get('/api/auth/me');
      } on ApiException catch (error) {
        if (error.statusCode != 401) rethrow;
      }
    }
    await _request('GET', path, rangeProbe: true);
    final access = _cookies['frame_access'];
    return (
      url: url,
      headers: {
        if (access != null && (!access.secure || url.scheme == 'https'))
          'Cookie': '${access.name}=${access.value}',
      },
    );
  }

  Future<dynamic> _request(String method, String path,
      {Map<String, dynamic>? data,
      Map<String, dynamic>? query,
      bool rangeProbe = false}) async {
    final first = await _send(method, path,
        data: data, query: query, rangeProbe: rangeProbe);
    final mayRefresh = path != '/api/auth/login' &&
        path != '/api/auth/logout' &&
        _sessionCookieHeader.isNotEmpty;
    final result = first.statusCode == 401 && mayRefresh && await _refreshOnce()
        ? await _send(method, path,
            data: data, query: query, rangeProbe: rangeProbe)
        : first;
    return _bodyOrError(result);
  }

  dynamic _bodyOrError(Response<dynamic> result) {
    if (result.statusCode! >= 200 && result.statusCode! < 300) {
      return result.data;
    }
    final body = result.data;
    final message = body is Map ? body['message'] : null;
    throw ApiException(
      message is String ? message : '服务请求失败（${result.statusCode}）',
      statusCode: result.statusCode,
    );
  }

  Future<bool> _refreshOnce() {
    return _refresh ??= _send('POST', '/api/auth/refresh').then((response) {
      if (response.statusCode == 401) clearSession();
      return response.statusCode == 204;
    }).whenComplete(() => _refresh = null);
  }

  bool get hasSession => _sessionCookieHeader.isNotEmpty;

  Stream<Map<String, dynamic>> assistantEvents(Map<String, dynamic> data,
      {required CancelToken cancel}) async* {
    var response = await _send('POST', '/api/ai/stream',
        data: data, binary: true, upload: true, cancellation: cancel);
    if (response.statusCode == 401 && hasSession) {
      await (response.data as ResponseBody).stream.listen(null).cancel();
      if (await _refreshOnce()) {
        response = await _send('POST', '/api/ai/stream',
            data: data, binary: true, upload: true, cancellation: cancel);
      } else {
        throw const ApiException('请重新登录。', statusCode: 401);
      }
    }
    final body = response.data as ResponseBody;
    if (response.statusCode != 200) {
      await body.stream.listen(null).cancel();
      throw ApiException('助手暂时无法回复（${response.statusCode}），请重试。',
          statusCode: response.statusCode);
    }
    var done = false;
    try {
      await for (final line in body.stream
          .cast<List<int>>()
          .transform(utf8.decoder)
          .transform(const LineSplitter())) {
        if (line.isEmpty) continue;
        if (line.length > 65536) throw const ApiException('回复数据过长。');
        final event = jsonDecode(line);
        if (event is! Map<String, dynamic>) throw const ApiException('回复格式无效。');
        if (event['type'] == 'error') {
          throw ApiException(event['message'] is String
              ? event['message'] as String
              : '回复未完成，请重试。');
        }
        yield event;
        if (event['type'] == 'done') {
          done = true;
          break;
        }
      }
      if (!done) throw const ApiException('回复中断，请重试。');
    } finally {
      if (!cancel.isCancelled) cancel.cancel('stream closed');
    }
  }

  String get _sessionCookieHeader => _cookies.values
      .where((cookie) => !cookie.secure || baseUrl.scheme == 'https')
      .map((cookie) => '${cookie.name}=${cookie.value}')
      .join('; ');

  Future<Response<dynamic>> _send(String method, String path,
      {Object? data,
      Map<String, dynamic>? query,
      Map<String, Object>? headers,
      void Function(int sent, int total)? onSendProgress,
      bool binary = false,
      bool rangeProbe = false,
      bool upload = false,
      CancelToken? cancellation}) async {
    final developmentHost = kDebugMode &&
        ['10.0.2.2', '127.0.0.1', 'localhost'].contains(baseUrl.host);
    if (baseUrl.host.isEmpty ||
        (baseUrl.scheme != 'https' &&
            !(baseUrl.scheme == 'http' && developmentHost))) {
      throw const ApiException('请通过 SORAPLAY_API_URL 配置 SoraPlay HTTPS 地址。');
    }
    final session = _sessionCookieHeader;
    final cancel = cancellation ?? CancelToken();
    try {
      final url = resolve(path);
      final assistant = path == '/api/messages/yoho' ||
          path == '/api/ai/stream' ||
          path.endsWith('/visual/ask');
      final request = _dio.requestUri<dynamic>(
        query == null ? url : url.replace(queryParameters: query),
        cancelToken: cancel,
        data: data,
        onSendProgress: onSendProgress,
        options: Options(
          method: method,
          followRedirects: false,
          sendTimeout: upload ? const Duration(minutes: 5) : null,
          receiveTimeout:
              upload || assistant ? const Duration(minutes: 3) : null,
          responseType: rangeProbe || binary ? ResponseType.stream : null,
          headers: {
            ...?headers,
            if (method != 'GET') 'X-Frame-Request': '1',
            if (session.isNotEmpty) 'Cookie': session,
            if (rangeProbe) 'Range': 'bytes=0-0',
          },
          validateStatus: (status) => status != null,
        ),
      );
      final response = await (upload
          ? request
          : request.timeout(
              Duration(seconds: assistant ? 185 : 12),
              onTimeout: () {
                cancel.cancel();
                throw const ApiException('连接 SoraPlay 超时，请重试。');
              },
            ));
      if (rangeProbe && response.data is ResponseBody) {
        final body = response.data as ResponseBody;
        await body.stream.listen(null).cancel();
        return Response<dynamic>(
            requestOptions: response.requestOptions,
            statusCode: response.statusCode,
            headers: response.headers);
      }
      for (final value in response.headers['set-cookie'] ?? <String>[]) {
        final cookie = Cookie.fromSetCookieValue(value);
        if (cookie.name != 'frame_access' && cookie.name != 'frame_session') {
          continue;
        }
        if (cookie.value.isEmpty || cookie.maxAge == 0) {
          _cookies.remove(cookie.name);
        } else {
          _cookies[cookie.name] = cookie;
        }
      }
      return response;
    } on DioException {
      throw const ApiException('暂时无法连接 SoraPlay 服务器，请稍后重试。');
    }
  }
}

class ApiException implements Exception {
  const ApiException(this.message, {this.statusCode});

  final String message;
  final int? statusCode;

  @override
  String toString() => message;
}
