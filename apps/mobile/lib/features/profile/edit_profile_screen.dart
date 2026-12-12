import 'package:flutter/material.dart';

import '../../core/api_client.dart';
import '../../models/account.dart';
import '../../providers/session_controller.dart';

class EditProfileScreen extends StatefulWidget {
  const EditProfileScreen({
    super.key,
    required this.account,
    required this.session,
  });

  final Account account;
  final SessionController session;

  @override
  State<EditProfileScreen> createState() => _EditProfileScreenState();
}

class _EditProfileScreenState extends State<EditProfileScreen> {
  final form = GlobalKey<FormState>();
  late final displayName = TextEditingController(text: widget.account.name);
  late final bio = TextEditingController(text: widget.account.bio);
  bool saving = false;
  String? error;

  @override
  void dispose() {
    displayName.dispose();
    bio.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (saving || !form.currentState!.validate()) return;
    FocusScope.of(context).unfocus();
    setState(() {
      saving = true;
      error = null;
    });
    try {
      await widget.session.updateProfile(
        displayName: displayName.text.trim(),
        bio: bio.text.trim(),
      );
      if (mounted) Navigator.of(context).pop();
    } on ApiException catch (failure) {
      if (mounted) setState(() => error = failure.message);
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
        canPop: !saving,
        child: Scaffold(
          appBar: AppBar(title: const Text('修改资料')),
          body: SafeArea(
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 640),
                child: Form(
                  key: form,
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(18, 12, 18, 24),
                    children: [
                      TextFormField(
                        controller: displayName,
                        enabled: !saving,
                        maxLength: 40,
                        textInputAction: TextInputAction.next,
                        decoration: const InputDecoration(labelText: '昵称'),
                        validator: (value) =>
                            (value?.trim().isEmpty ?? true) ? '请输入昵称' : null,
                      ),
                      const SizedBox(height: 8),
                      TextFormField(
                        controller: bio,
                        enabled: !saving,
                        minLines: 3,
                        maxLines: 5,
                        maxLength: 160,
                        decoration: const InputDecoration(labelText: '个性签名'),
                      ),
                      if (error != null)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 12),
                          child: Text(
                            error!,
                            style: TextStyle(
                                color: Theme.of(context).colorScheme.error),
                          ),
                        ),
                      FilledButton(
                        onPressed: saving ? null : _save,
                        child: Text(saving ? '正在保存' : '保存'),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      );
}
