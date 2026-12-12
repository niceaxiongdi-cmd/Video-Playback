import 'package:flutter/foundation.dart';

import '../core/api_client.dart';
import '../models/account.dart';
import '../models/auth.dart';
import '../services/soraplay_service.dart';

class SessionController extends ValueNotifier<Account?> {
  SessionController(this._service) : super(null);

  final SoraPlayService _service;
  bool _disposed = false;

  Future<void> login(String identifier, String password,
          {AuthChannel? channel}) =>
      _open(_service.login(identifier, password, channel: channel));

  Future<void> loginWithCode(String identifier, String code) =>
      _open(_service.loginWithCode(identifier, code));

  Future<void> register({
    required AuthChannel channel,
    required String identifier,
    required String displayName,
    required String password,
    required String code,
  }) =>
      _open(_service.register(
        channel: channel,
        identifier: identifier,
        displayName: displayName,
        password: password,
        code: code,
      ));

  Future<void> updateProfile({
    required String displayName,
    required String bio,
  }) async {
    final account =
        await _service.updateProfile(displayName: displayName, bio: bio);
    if (!_disposed && value?.uid == account.uid) value = account;
  }

  Future<void> refreshProfile() async {
    final previous = value;
    if (_disposed || previous == null) return;
    Account? current;
    try {
      current = await _service.currentAccount();
    } on ApiException catch (error) {
      if (error.statusCode != 401) rethrow;
    }
    if (!_disposed && identical(value, previous)) value = current;
  }

  Future<void> _open(Future<Account> request) async {
    final account = await request;
    if (!_disposed) value = account;
  }

  Future<void> logout() async {
    await _service.logout();
    if (!_disposed) value = null;
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}
