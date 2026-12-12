import 'dart:async';

import 'package:flutter/widgets.dart';

import '../core/api_client.dart';
import '../services/soraplay_service.dart';
import 'session_controller.dart';

class InboxController with WidgetsBindingObserver {
  InboxController(this.service, this.session) {
    WidgetsBinding.instance.addObserver(this);
    session.addListener(_sessionChanged);
    _sessionChanged();
  }

  final SoraPlayService service;
  final SessionController session;
  final unread = ValueNotifier(0);
  final conversations = ValueNotifier(0);
  final reviews = ValueNotifier(0);
  final history = ValueNotifier(0);
  String? _uid;
  StreamSubscription<String>? _subscription;
  Timer? _retry;
  Timer? _fallback;
  Timer? _countRetry;
  int _retrySeconds = 1;
  int _request = 0;
  bool _active = true;

  void _sessionChanged() {
    if (_uid == session.value?.uid) return;
    _stop();
    _uid = session.value?.uid;
    unread.value = 0;
    if (_active && _uid != null) _start();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.inactive) return;
    final active = state == AppLifecycleState.resumed;
    if (active == _active) return;
    _active = active;
    if (!active) {
      _stop();
    } else if (_uid != null) {
      _start();
    }
  }

  void _start() {
    _retrySeconds = 1;
    _syncAll();
    _connect();
  }

  void _connect() {
    _subscription = service.messageEvents().listen((event) {
      if (event == 'connected') {
        _fallback?.cancel();
        _fallback = null;
        _retrySeconds = 1;
        _syncAll();
      } else if (event == 'message') {
        history.value++;
        refreshDirect();
      } else if (event == 'direct-messages-read') {
        refreshDirect();
      } else if (event == 'review-notices') {
        reviews.value++;
        refreshCount();
      }
    }, onDone: () {
      _fallback ??=
          Timer.periodic(const Duration(seconds: 10), (_) => _syncAll());
      _retry = Timer(Duration(seconds: _retrySeconds), _connect);
      if (_retrySeconds < 16) _retrySeconds *= 2;
    });
  }

  void _syncAll() {
    history.value++;
    reviews.value++;
    refreshDirect();
  }

  void refreshDirect() {
    conversations.value++;
    refreshCount();
  }

  Future<void> refreshCount() async {
    if (!_active || _uid == null) return;
    final request = ++_request;
    _countRetry?.cancel();
    try {
      final count = await service.unreadMessages();
      if (request == _request) unread.value = count;
    } on ApiException {
      if (request == _request) {
        _countRetry = Timer(const Duration(seconds: 5), refreshCount);
      }
    }
  }

  void _stop() {
    _request++;
    _countRetry?.cancel();
    _subscription?.cancel();
    _retry?.cancel();
    _fallback?.cancel();
    _fallback = null;
  }

  void dispose() {
    _active = false;
    _stop();
    session.removeListener(_sessionChanged);
    WidgetsBinding.instance.removeObserver(this);
    unread.dispose();
    conversations.dispose();
    reviews.dispose();
    history.dispose();
  }
}
