import 'dart:math';
import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import '../../models/assistant.dart';
import '../../common/knowledge_references.dart';
import '../player/player_screen.dart';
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
  static String newConversation() {
    final random = Random.secure();
    return List.generate(
            16, (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'))
        .join();
  }

  String conversationId = newConversation();
  final draft = TextEditingController();
  final history = <Map<String, String>>[];
  final messages =
      <({String text, bool own, List<KnowledgeCitation> citations})>[];
  bool waiting = false;
  String partial = '';
  String? sendError;
  CancelToken? cancellation;

  @override
  void dispose() {
    cancellation?.cancel('left conversation');
    draft.dispose();
    super.dispose();
  }

  Future<void> send() async {
    final question = draft.text.trim();
    if (waiting || question.isEmpty) return;
    setState(() {
      waiting = true;
      partial = '';
      sendError = null;
      messages.add((text: question, own: true, citations: const []));
      draft.clear();
    });
    Timer? deadline;
    try {
      final cancel = cancellation = CancelToken();
      deadline = Timer(
          const Duration(seconds: 185), () => cancel.cancel('reply timeout'));
      AssistantEvent? completed;
      await for (final event in widget.service.watchYoho(
          question, List.of(history),
          conversationId: conversationId, cancel: cancel)) {
        if (!mounted || cancel.isCancelled) return;
        if (event.type == 'delta') {
          if (partial.length + event.text.length > 32000) {
            throw const ApiException('回复过长，请缩小问题范围。');
          }
          setState(() => partial += event.text);
        }
        if (event.type == 'done') completed = event;
      }
      if (!mounted) return;
      final reply = completed;
      if (reply == null || reply.text.trim().isEmpty) {
        throw const ApiException('回复未完成，请重试。');
      }
      messages.add((text: reply.text, own: false, citations: reply.citations));
      if (reply.mode == 'ai') {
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
      sendError = error is ApiException ? error.message : '发送失败，请重试。';
    } finally {
      deadline?.cancel();
      cancellation?.cancel('request ended');
      if (mounted) setState(() => waiting = false);
    }
  }

  Future<void> showUsage() async {
    try {
      final usage = await widget.service.aiUsage();
      if (!mounted) return;
      await showDialog<void>(
          context: context,
          builder: (_) => AlertDialog(
                  title: const Text('我的 AI 用量 · 近 7 天'),
                  content: Text(usage['enabled'] == false
                      ? '用量统计尚未启用。'
                      : '调用 ${usage['calls']} 次\n输入 ${usage['inputTokens']} tokens\n输出 ${usage['outputTokens']} tokens\n'
                          '估算费用：${usage['estimatedCost'] == null ? '未配置价格' : '${usage['estimatedCost']} ${usage['currency']}'}\n'
                          '未计价调用 ${usage['unpricedCalls'] ?? 0} 次'),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(context),
                        child: const Text('关闭'))
                  ]));
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('暂时无法读取用量。')));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = [
      (
        text:
            '你好，我是 yoho助手。发送“我的主页”查看本人记录，或粘贴本站视频链接，问我指定时间的画面和字幕。离开会话后记录会清空，请勿发送敏感信息。',
        own: false,
        citations: <KnowledgeCitation>[]
      ),
      ...messages,
      if (waiting)
        (
          text: partial.isEmpty ? '正在回复…' : partial,
          own: false,
          citations: <KnowledgeCitation>[]
        ),
    ];
    return Scaffold(
      appBar: AppBar(title: const Text('yoho助手 · 测试中'), actions: [
        IconButton(
            tooltip: '我的用量',
            onPressed: showUsage,
            icon: const Icon(Icons.bar_chart)),
        IconButton(
            tooltip: '清空对话',
            icon: const Icon(Icons.delete_outline),
            onPressed: waiting || messages.isEmpty
                ? null
                : () => setState(() {
                      messages.clear();
                      history.clear();
                      conversationId = newConversation();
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
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SelectableText(item.text),
                      if (!item.own && !waiting)
                        Wrap(
                            children: RegExp(r'/watch/([a-zA-Z0-9-]{1,100})')
                                .allMatches(item.text)
                                .toList()
                                .indexed
                                .map((entry) => TextButton(
                                    onPressed: () async {
                                      try {
                                        final video = await widget.service
                                            .video(entry.$2.group(1)!);
                                        if (!context.mounted) return;
                                        await Navigator.of(context).push(
                                            MaterialPageRoute<void>(
                                                builder: (_) => PlayerScreen(
                                                    video: video,
                                                    service: widget.service)));
                                      } catch (_) {
                                        if (context.mounted) {
                                          ScaffoldMessenger.of(context)
                                              .showSnackBar(const SnackBar(
                                                  content: Text(
                                                      '视频暂时无法打开，请刷新后重试。')));
                                        }
                                      }
                                    },
                                    child: Text('打开第${entry.$1 + 1}个视频')))
                                .toList()),
                      if (item.citations.isNotEmpty)
                        KnowledgeReferences(
                            citations: item.citations, service: widget.service)
                    ]),
              ),
            );
          },
        )),
        if (sendError != null)
          Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Text(sendError!,
                  style:
                      TextStyle(color: Theme.of(context).colorScheme.error))),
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
