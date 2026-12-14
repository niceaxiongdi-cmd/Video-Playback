import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../core/app_theme.dart';
import '../../services/soraplay_service.dart';

class YohoScreen extends StatefulWidget {
  const YohoScreen({super.key, required this.service});
  final SoraPlayService service;

  @override
  State<YohoScreen> createState() => _YohoScreenState();
}

class _YohoScreenState extends State<YohoScreen> {
  final draft = TextEditingController();
  final history = <Map<String, String>>[];
  final messages = <({String text, bool own})>[];
  bool waiting = false;

  @override
  void dispose() {
    draft.dispose();
    super.dispose();
  }

  Future<void> send() async {
    final question = draft.text.trim();
    if (waiting || question.isEmpty) return;
    setState(() {
      waiting = true;
      messages.add((text: question, own: true));
      draft.clear();
    });
    try {
      final reply = await widget.service.askYoho(question, List.of(history));
      if (!mounted) return;
      messages.add((text: reply.text, own: false));
      if (reply.includeInHistory) {
        history.add({
          'question': question,
          'answer': reply.text.length > 4000
              ? reply.text.substring(0, 4000)
              : reply.text
        });
        if (history.length > 3) history.removeAt(0);
      }
    } catch (error) {
      if (!mounted) return;
      messages.removeLast();
      draft.text = question;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(error is ApiException ? error.message : '发送失败，请重试。'),
      ));
    } finally {
      if (mounted) setState(() => waiting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = [
      (
        text: '你好，我是 yoho助手。可以问我问题，也可以贴字幕让我总结，或发送“我的账号信息”查看本人的资料。离开会话后记录会清空，请勿发送敏感信息。',
        own: false
      ),
      ...messages,
      if (waiting) (text: '正在回复…', own: false),
    ];
    return Scaffold(
      appBar: AppBar(title: const Text('yoho助手 · 测试中'), actions: [
        IconButton(
            tooltip: '清空对话',
            icon: const Icon(Icons.delete_outline),
            onPressed: waiting || messages.isEmpty
                ? null
                : () => setState(() {
                      messages.clear();
                      history.clear();
                    })),
      ]),
      body: SafeArea(
          child: Column(children: [
        Expanded(
            child: ListView.builder(
          padding: const EdgeInsets.all(16),
          reverse: true,
          itemCount: items.length,
          itemBuilder: (_, index) {
            final item = items[items.length - 1 - index];
            return Align(
              alignment:
                  item.own ? Alignment.centerRight : Alignment.centerLeft,
              child: Container(
                constraints: BoxConstraints(
                    maxWidth: MediaQuery.sizeOf(context).width * .79),
                padding: const EdgeInsets.all(12),
                margin: const EdgeInsets.only(bottom: 12),
                decoration: BoxDecoration(
                  color: item.own ? soraBlush : Colors.white,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: SelectableText(item.text),
              ),
            );
          },
        )),
        Padding(
            padding: const EdgeInsets.all(12),
            child: Row(children: [
              Expanded(
                  child: TextField(
                controller: draft,
                readOnly: waiting,
                minLines: 1,
                maxLines: 4,
                maxLength: 2000,
                textInputAction: TextInputAction.send,
                onSubmitted: (_) => send(),
                decoration: const InputDecoration(
                    hintText: '给 yoho助手发消息', counterText: ''),
              )),
              IconButton.filled(
                  tooltip: '发送',
                  onPressed: waiting ? null : send,
                  icon: const Icon(Icons.send_rounded)),
            ])),
      ])),
    );
  }
}
