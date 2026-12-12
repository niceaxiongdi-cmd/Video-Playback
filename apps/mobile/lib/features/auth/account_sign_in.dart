import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/api_client.dart';
import '../../core/app_theme.dart';
import '../../models/auth.dart';
import '../../providers/session_controller.dart';
import '../../services/soraplay_service.dart';

enum _AuthAction { login, register, resetPassword }

enum _AuthMode {
  phone(AuthChannel.phone),
  email(AuthChannel.email),
  code(AuthChannel.phone);

  const _AuthMode(this.channel);
  final AuthChannel channel;
}

typedef _Contact = ({AuthChannel channel, String identifier});

class AccountSignIn extends StatelessWidget {
  const AccountSignIn({
    super.key,
    required this.session,
    required this.service,
  });

  final SessionController session;
  final SoraPlayService service;

  @override
  Widget build(BuildContext context) => _AuthForm(
        action: _AuthAction.login,
        session: session,
        service: service,
      );
}

class _AuthForm extends StatefulWidget {
  const _AuthForm({
    required this.action,
    required this.session,
    required this.service,
    this.initialContact,
  });

  final _AuthAction action;
  final SessionController session;
  final SoraPlayService service;
  final _Contact? initialContact;

  @override
  State<_AuthForm> createState() => _AuthFormState();
}

class _AuthFormState extends State<_AuthForm> {
  final form = GlobalKey<FormState>();
  final contactField = GlobalKey<FormFieldState<String>>();
  late final identifier = TextEditingController(
    text: widget.initialContact?.identifier,
  );
  final displayName = TextEditingController();
  final password = TextEditingController();
  final confirmation = TextEditingController();
  final code = TextEditingController();
  final resendAfter = <_Contact, DateTime>{};
  late _AuthMode mode = widget.initialContact?.channel == AuthChannel.email
      ? _AuthMode.email
      : _AuthMode.phone;
  Timer? timer;
  String? error;
  String? notice;
  bool submitting = false;
  bool sending = false;
  bool showPassword = false;

  bool get isLogin => widget.action == _AuthAction.login;
  bool get isRegister => widget.action == _AuthAction.register;
  bool get needsCode => !isLogin || mode == _AuthMode.code;
  bool get needsPassword => mode != _AuthMode.code;
  bool get busy => submitting || sending;

  String get buttonLabel => switch (widget.action) {
        _AuthAction.login => '登录',
        _AuthAction.register => '注册',
        _AuthAction.resetPassword => '重置密码',
      };

  String get contactLabel => mode.channel == AuthChannel.phone ? '手机号' : '邮箱';
  String get codeLabel => mode.channel == AuthChannel.phone ? '短信验证码' : '邮箱验证码';

  _Contact get contact {
    final input = identifier.text.trim();
    if (mode.channel == AuthChannel.email) {
      return (channel: mode.channel, identifier: input.toLowerCase());
    }
    final digits = input.replaceAll(RegExp(r'[\s()\-]'), '');
    final national = RegExp(r'^1[3-9]\d{9}$').hasMatch(digits);
    return (
      channel: mode.channel,
      identifier: national ? '+86$digits' : digits
    );
  }

  int get secondsLeft {
    final expires = resendAfter[contact];
    if (expires == null) return 0;
    final remaining = expires.difference(DateTime.now()).inMilliseconds;
    return remaining > 0 ? (remaining + 999) ~/ 1000 : 0;
  }

  @override
  void dispose() {
    timer?.cancel();
    identifier.dispose();
    displayName.dispose();
    password.dispose();
    confirmation.dispose();
    code.dispose();
    super.dispose();
  }

  void _switch(_AuthMode next) {
    if (mode == next || busy) return;
    FocusScope.of(context).unfocus();
    form.currentState?.reset();
    setState(() {
      mode = next;
      identifier.clear();
      displayName.clear();
      password.clear();
      confirmation.clear();
      code.clear();
      showPassword = false;
      error = null;
      notice = null;
    });
  }

  void _contactChanged(String _) {
    code.clear();
    setState(() {
      error = null;
      notice = null;
    });
  }

  String? _validateContact(String? _) {
    final value = contact.identifier;
    if (value.isEmpty) return '请输入$contactLabel';
    final valid = mode.channel == AuthChannel.phone
        ? RegExp(r'^\+[1-9]\d{7,14}$').hasMatch(value)
        : value.length <= 254 &&
            RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(value);
    if (valid) return null;
    return mode.channel == AuthChannel.phone
        ? '请输入有效的手机号，其他地区请带上国际区号'
        : '请输入有效的邮箱';
  }

  void _startCooldown(_Contact destination, int seconds) {
    resendAfter[destination] = DateTime.now().add(Duration(seconds: seconds));
    timer ??= Timer.periodic(const Duration(seconds: 1), (current) {
      if (!mounted) return;
      setState(() {
        final now = DateTime.now();
        resendAfter.removeWhere((_, expires) => !expires.isAfter(now));
        if (resendAfter.isEmpty) {
          current.cancel();
          timer = null;
        }
      });
    });
  }

  Future<void> _sendCode() async {
    if (busy || secondsLeft > 0 || !contactField.currentState!.validate()) {
      return;
    }
    final destination = contact;
    final label = codeLabel;
    final purpose = switch (widget.action) {
      _AuthAction.login => AuthCodePurpose.login,
      _AuthAction.register => AuthCodePurpose.register,
      _AuthAction.resetPassword => AuthCodePurpose.passwordReset,
    };
    setState(() {
      sending = true;
      error = null;
      notice = null;
    });
    try {
      final receipt = await widget.service.requestAuthCode(
        channel: destination.channel,
        identifier: destination.identifier,
        purpose: purpose,
      );
      if (!mounted) return;
      setState(() {
        _startCooldown(destination, receipt.retryAfterSeconds);
        notice = receipt.consoleDelivery
            ? '开发环境的验证码可在后端日志中查看。'
            : isLogin || isRegister
                ? '请查看$label。'
                : '若账号已绑定此联系方式，你会收到验证码。';
      });
    } on ApiException catch (failure) {
      if (mounted) setState(() => error = failure.message);
    } finally {
      if (mounted) setState(() => sending = false);
    }
  }

  Future<void> _submit() async {
    if (busy) return;
    final navigator = Navigator.of(context);
    if (!form.currentState!.validate()) {
      if (isLogin) {
        FocusScope.of(context).unfocus();
        _showLoginResult(
          navigator,
          '登录失败',
          contactField.currentState?.errorText ??
              (needsCode ? '请输入 6 位短信验证码。' : '请输入密码。'),
        );
      }
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      submitting = true;
      error = null;
    });
    final destination = contact;
    try {
      switch (widget.action) {
        case _AuthAction.login:
          if (mode == _AuthMode.code) {
            await widget.session
                .loginWithCode(destination.identifier, code.text);
          } else {
            await widget.session.login(destination.identifier, password.text,
                channel: destination.channel);
          }
        case _AuthAction.register:
          await widget.session.register(
            channel: destination.channel,
            identifier: destination.identifier,
            displayName: displayName.text.trim(),
            password: password.text,
            code: code.text,
          );
        case _AuthAction.resetPassword:
          await widget.service.resetPassword(
            channel: destination.channel,
            identifier: destination.identifier,
            code: code.text,
            password: password.text,
          );
      }
      if (isLogin) {
        _showLoginResult(navigator, '登录成功', '已进入个人中心。');
      }
      if (!mounted) return;
      if (needsPassword) TextInput.finishAutofillContext();
      password.clear();
      confirmation.clear();
      code.clear();
      if (!isLogin) Navigator.of(context).pop(destination);
    } on ApiException catch (failure) {
      _submitFailure(navigator, failure.message);
    } catch (_) {
      _submitFailure(navigator, '账号服务响应异常，请稍后重试。');
    } finally {
      if (mounted) setState(() => submitting = false);
    }
  }

  void _submitFailure(NavigatorState navigator, String message) {
    if (!mounted) return;
    setState(() => error = message);
    if (isLogin) _showLoginResult(navigator, '登录失败', message);
  }

  void _showLoginResult(
      NavigatorState navigator, String title, String message) {
    if (!navigator.mounted) return;
    unawaited(showDialog<void>(
      context: navigator.context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('确定'),
          ),
        ],
      ),
    ));
  }

  Future<void> _open(_AuthAction action) async {
    FocusScope.of(context).unfocus();
    final session = widget.session;
    final service = widget.service;
    final selected = action == _AuthAction.resetPassword
        ? (channel: mode.channel, identifier: identifier.text)
        : null;
    final result = await Navigator.of(context).push<_Contact>(
      MaterialPageRoute(
        builder: (context) => Scaffold(
          appBar: AppBar(
            title: Text(action == _AuthAction.register ? '注册' : '找回密码'),
          ),
          body: SafeArea(
            top: false,
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 640),
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(18, 12, 18, 24),
                  children: [
                    _AuthForm(
                      action: action,
                      session: session,
                      service: service,
                      initialContact: selected,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
    if (!mounted || result == null || action != _AuthAction.resetPassword) {
      return;
    }
    form.currentState?.reset();
    setState(() {
      mode = result.channel == AuthChannel.phone
          ? _AuthMode.phone
          : _AuthMode.email;
      identifier.text = result.identifier;
      password.clear();
      code.clear();
      showPassword = false;
      error = null;
      notice = '密码已重置，请用新密码登录。';
    });
  }

  @override
  Widget build(BuildContext context) => PopScope(
        canPop: !submitting,
        child: AutofillGroup(
          onDisposeAction: AutofillContextAction.cancel,
          child: Form(
            key: form,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (isLogin) ...[
                  const _SignInBanner(),
                  const SizedBox(height: 14),
                ],
                Wrap(
                  spacing: 7,
                  children: [
                    for (final method in _AuthMode.values)
                      if (method != _AuthMode.code || isLogin)
                        ChoiceChip(
                          label: Text(switch (method) {
                            _AuthMode.phone => isLogin ? '手机号密码' : '手机号',
                            _AuthMode.email => isLogin ? '邮箱密码' : '邮箱',
                            _AuthMode.code => '验证码登录',
                          }),
                          selected: mode == method,
                          onSelected: busy ? null : (_) => _switch(method),
                        ),
                  ],
                ),
                const SizedBox(height: 10),
                if (isRegister) ...[
                  TextFormField(
                    controller: displayName,
                    enabled: !busy,
                    maxLength: 40,
                    autofillHints: const [AutofillHints.nickname],
                    textInputAction: TextInputAction.next,
                    decoration: const InputDecoration(labelText: '昵称'),
                    validator: (value) =>
                        (value?.trim().isEmpty ?? true) ? '请输入昵称' : null,
                  ),
                  const SizedBox(height: 8),
                ],
                TextFormField(
                  key: contactField,
                  controller: identifier,
                  enabled: !busy,
                  keyboardType: mode.channel == AuthChannel.phone
                      ? TextInputType.phone
                      : TextInputType.emailAddress,
                  autofillHints: [
                    if (isLogin)
                      AutofillHints.username
                    else if (mode.channel == AuthChannel.phone)
                      AutofillHints.telephoneNumber
                    else
                      AutofillHints.email,
                  ],
                  autocorrect: false,
                  textInputAction: TextInputAction.next,
                  decoration: InputDecoration(
                    labelText: contactLabel,
                    prefixIcon: Icon(mode.channel == AuthChannel.phone
                        ? Icons.phone_outlined
                        : Icons.mail_outline_rounded),
                  ),
                  onChanged: _contactChanged,
                  validator: _validateContact,
                ),
                if (needsCode) ...[
                  const SizedBox(height: 12),
                  _codeField(),
                ],
                if (needsPassword) ...[
                  const SizedBox(height: 12),
                  _passwordField(),
                ],
                if (!isLogin) ...[
                  const SizedBox(height: 12),
                  TextFormField(
                    enabled: !busy,
                    controller: confirmation,
                    obscureText: !showPassword,
                    autofillHints: const [AutofillHints.newPassword],
                    textInputAction: TextInputAction.done,
                    onFieldSubmitted: (_) => _submit(),
                    decoration: const InputDecoration(labelText: '确认密码'),
                    validator: (value) =>
                        value == password.text ? null : '两次输入的密码不一致',
                  ),
                ],
                if (error != null || notice != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(
                      error ?? notice!,
                      style: TextStyle(
                        color: error == null
                            ? soraMuted
                            : Theme.of(context).colorScheme.error,
                      ),
                    ),
                  ),
                const SizedBox(height: 14),
                FilledButton(
                  onPressed: busy ? null : _submit,
                  child: Text(submitting ? '正在$buttonLabel' : buttonLabel),
                ),
                if (isLogin)
                  Wrap(
                    alignment: WrapAlignment.spaceBetween,
                    children: [
                      TextButton(
                        onPressed:
                            busy ? null : () => _open(_AuthAction.register),
                        child: const Text('注册账号'),
                      ),
                      TextButton(
                        onPressed: busy
                            ? null
                            : () => _open(_AuthAction.resetPassword),
                        child: const Text('找回密码'),
                      ),
                    ],
                  ),
              ],
            ),
          ),
        ),
      );

  Widget _codeField() {
    final time = secondsLeft;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: TextFormField(
            controller: code,
            enabled: !busy,
            autofillHints: const [AutofillHints.oneTimeCode],
            keyboardType: TextInputType.number,
            textInputAction:
                isLogin ? TextInputAction.done : TextInputAction.next,
            onFieldSubmitted: isLogin ? (_) => _submit() : null,
            inputFormatters: [
              FilteringTextInputFormatter.digitsOnly,
              LengthLimitingTextInputFormatter(6),
            ],
            decoration: InputDecoration(labelText: codeLabel),
            validator: (value) =>
                (value?.length ?? 0) == 6 ? null : '请输入 6 位验证码',
          ),
        ),
        const SizedBox(width: 8),
        OutlinedButton(
          onPressed: busy || time > 0 ? null : _sendCode,
          child: Text(sending
              ? '发送中…'
              : time > 0
                  ? '$time 秒后重发'
                  : '发送验证码'),
        ),
      ],
    );
  }

  Widget _passwordField() => TextFormField(
        controller: password,
        enabled: !busy,
        obscureText: !showPassword,
        autocorrect: false,
        enableSuggestions: false,
        autofillHints: [
          isLogin ? AutofillHints.password : AutofillHints.newPassword
        ],
        inputFormatters: [LengthLimitingTextInputFormatter(128)],
        textInputAction: isLogin ? TextInputAction.done : TextInputAction.next,
        onFieldSubmitted: isLogin ? (_) => _submit() : null,
        decoration: InputDecoration(
          labelText: widget.action == _AuthAction.resetPassword ? '新密码' : '密码',
          prefixIcon: const Icon(Icons.lock_outline_rounded),
          suffixIcon: IconButton(
            tooltip: showPassword ? '隐藏密码' : '显示密码',
            onPressed: busy
                ? null
                : () => setState(() => showPassword = !showPassword),
            icon: Icon(showPassword ? Icons.visibility_off : Icons.visibility),
          ),
        ),
        validator: (value) {
          final length = value?.length ?? 0;
          if (length == 0) return '请输入密码';
          if (!isLogin && (length < 8 || length > 128)) {
            return '密码须为 8 到 128 个字符';
          }
          return null;
        },
      );
}

class _SignInBanner extends StatelessWidget {
  const _SignInBanner();

  @override
  Widget build(BuildContext context) => ClipRRect(
        borderRadius: BorderRadius.circular(22),
        child: ColoredBox(
          color: soraBlush,
          child: Row(
            children: [
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.all(18),
                  child: Text(
                    '登录 SoraPlay',
                    style: Theme.of(context)
                        .textTheme
                        .headlineSmall
                        ?.copyWith(fontWeight: FontWeight.w800),
                  ),
                ),
              ),
              SizedBox(
                width: 110,
                height: 112,
                child: Image.asset(
                  'assets/sora-mascot.webp',
                  fit: BoxFit.cover,
                  alignment: Alignment.topCenter,
                ),
              ),
            ],
          ),
        ),
      );
}
