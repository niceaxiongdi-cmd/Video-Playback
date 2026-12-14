import 'dart:async';

import 'package:flutter/material.dart';

import 'comment_mentions.dart';
import '../../core/api_client.dart';
import '../../core/app_theme.dart';
import '../../models/video_comment.dart';
import '../../services/soraplay_service.dart';

/// 评论栏：条数、头像昵称、内容、点赞 / 不满 / 评论，底部固定评论输入框。
class VideoComments extends StatefulWidget {
  const VideoComments({
    super.key,
    required this.service,
    required this.videoId,
    required this.onCount,
    required this.onNotice,
  });

  final SoraPlayService service;
  final String videoId;
  final ValueChanged<int> onCount;
  final ValueChanged<String> onNotice;

  @override
  State<VideoComments> createState() => _VideoCommentsState();
}

class _VideoCommentsState extends State<VideoComments> {
  late final Timer clock;
  final composer = TextEditingController();
  final composerFocus = FocusNode();
  final scroll = ScrollController();
  final items = <VideoComment>[];
  final replies = <String, List<VideoComment>>{};
  String sort = 'likes';
  final conversations = <String, String>{};
  final requests = <String, Object>{};
  final expanded = <String>{};

  bool loading = true;
  bool more = false;
  bool sending = false;
  bool preview = false;
  int page = 1;
  int total = 0;
  int commentCount = 0;
  String? error;
  String? composerError;
  VideoComment? replyTo;

  @override
  void initState() {
    super.initState();
    clock = Timer.periodic(const Duration(seconds: 15), (_) => setState(() {}));
    unawaited(_load(reset: true));
  }

  @override
  void dispose() {
    clock.cancel();
    composer.dispose();
    composerFocus.dispose();
    scroll.dispose();
    super.dispose();
  }

  String _message(Object cause) =>
      cause is ApiException && cause.statusCode == 401
          ? '请先登录后再操作。'
          : cause is ApiException
              ? cause.message
              : '网络开小差了，请稍后重试。';

  Future<void> _load({bool reset = false}) async {
    if (reset) {
      page = 1;
      setState(() {
        loading = true;
        error = null;
      });
    } else {
      setState(() => more = true);
    }
    try {
      final result =
          await widget.service.comments(widget.videoId, page: page, sort: sort);
      if (!mounted) return;
      setState(() {
        final roots = result.items.where((item) => !item.isReply).toList();
        if (reset) {
          items
            ..clear()
            ..addAll(roots);
        } else {
          items.addAll(roots);
        }
        if (reset) {
          replies.clear();
          expanded.clear();
          conversations.clear();
          requests.clear();
        }
        for (final item in result.items.where((item) => item.isReply)) {
          replies.putIfAbsent(item.parentId!, () => []).add(item);
        }
        preview = result.preview;
        loading = false;
        more = false;
        error = null;
        total = result.total;
      });
      commentCount = result.commentCount;
      widget.onCount(commentCount);
    } catch (cause) {
      if (!mounted) return;
      setState(() {
        loading = false;
        more = false;
        error = _message(cause);
      });
    }
  }

  Future<void> _loadMore() async {
    if (more || preview) return;
    page += 1;
    await _load();
  }

  Future<void> _expand(VideoComment comment) async {
    if (expanded.contains(comment.id)) {
      setState(() => expanded.remove(comment.id));
      return;
    }
    setState(() => expanded.add(comment.id));
    if (replies.containsKey(comment.id)) return;
    await _showReplies(comment.id);
  }

  Future<void> _showReplies(String root, [String? conversation]) async {
    final request = Object();
    requests[root] = request;
    try {
      final rows = <VideoComment>[];
      var number = 1;
      while (true) {
        final result = await widget.service.comments(widget.videoId,
            parentId: root, limit: 50, page: number++, conversation: conversation);
        if (!mounted || requests[root] != request) return;
        rows.addAll(result.items);
        if (!result.hasMore || result.items.isEmpty) break;
      }
      setState(() {
        replies[root] = rows;
        if (conversation == null) {
          conversations.remove(root);
        } else {
          conversations[root] = conversation;
        }
      });
    } catch (cause) {
      if (mounted && requests[root] == request) widget.onNotice(_message(cause));
    }
  }

  VideoComment? _find(String id) {
    for (final item in items) {
      if (item.id == id) return item;
      for (final reply in replies[item.id] ?? const <VideoComment>[]) {
        if (reply.id == id) return reply;
      }
    }
    return null;
  }

  void _replace(VideoComment value) {
    final index = items.indexWhere((item) => item.id == value.id);
    if (index >= 0) {
      setState(() => items[index] = value);
      return;
    }
    for (final entry in replies.entries) {
      final local = entry.value.indexWhere((item) => item.id == value.id);
      if (local >= 0) {
        setState(() => entry.value[local] = value);
        return;
      }
    }
  }

  Future<void> _react(VideoComment comment, String reaction) async {
    final next = comment.reaction == reaction ? null : reaction;
    final optimistic = comment.copyWith(
      reaction: next,
      clearReaction: next == null,
      likeCount: comment.likeCount +
          (next == 'like' ? 1 : 0) -
          (comment.reaction == 'like' ? 1 : 0),
      dislikeCount: comment.dislikeCount +
          (next == 'dislike' ? 1 : 0) -
          (comment.reaction == 'dislike' ? 1 : 0),
    );
    _replace(optimistic);
    try {
      final result = await widget.service
          .reactToComment(widget.videoId, comment.id, next);
      if (!mounted) return;
      _replace(comment.copyWith(
        likeCount: result.likeCount,
        dislikeCount: result.dislikeCount,
        reaction: result.reaction,
        clearReaction: result.reaction == null,
      ));
    } catch (cause) {
      if (!mounted) return;
      _replace(comment);
      widget.onNotice(_message(cause));
    }
  }

  void _reply(VideoComment comment) {
    setState(() {
      replyTo = comment;
      composerError = null;
    });
    composerFocus.requestFocus();
  }

  void _mention() {
    final selection = composer.selection;
    final start = selection.isValid ? selection.start : composer.text.length;
    final end = selection.isValid ? selection.end : start;
    final text = composer.text.replaceRange(start, end, '@');
    if (text.length > 300) return;
    composer.value = TextEditingValue(text: text,
        selection: TextSelection.collapsed(offset: start + 1));
    composerFocus.requestFocus();
  }

  Future<void> _watchAssistant(VideoComment question) async {
    final videoId = widget.videoId;
    final rootId = question.parentId ?? question.id;
    try {
      while (mounted && widget.videoId == videoId) {
        await Future<void>.delayed(const Duration(seconds: 2));
        if (!mounted || widget.videoId != videoId) return;
        final status = await widget.service.assistantCommentStatus(videoId, question.id);
        if (!mounted || widget.videoId != videoId) return;
        if (status == 'pending') continue;
        final current = _find(question.id);
        if (current != null) _replace(current.copyWith(assistantStatus: status));
        if (status != 'answered') {
          widget.onNotice('评论已发布，yoho助手暂时无法回复。');
          return;
        }
        await _showReplies(rootId, conversations[rootId]);
        if (!mounted || widget.videoId != videoId) return;
        final root = _find(rootId);
        if (root != null) _replace(root.copyWith(replyCount: root.replyCount + 1));
        setState(() => expanded.add(rootId));
        final counts = await widget.service.comments(videoId, limit: 1);
        if (mounted && widget.videoId == videoId) {
          commentCount = counts.commentCount;
          widget.onCount(commentCount);
        }
        return;
      }
    } catch (_) {
      if (mounted) widget.onNotice('评论已发布，请稍后刷新查看回复。');
    }
  }

  Future<void> _send() async {
    if (sending) return;
    final body = composer.text.trim();
    if (body.isEmpty) return;
    setState(() {
      sending = true;
      composerError = null;
    });
    try {
      final created = await widget.service
          .addComment(widget.videoId, body, parentId: replyTo?.id);
      if (!mounted) return;
      composer.clear();
      final target = replyTo;
      setState(() {
        sending = false;
        replyTo = null;
      });
      if (created.assistantStatus == 'pending') unawaited(_watchAssistant(created));
      if (target != null) {
        final rootId = target.parentId ?? target.id;
        final root = _find(rootId);
        if (root != null) _replace(root.copyWith(replyCount: root.replyCount + 1));
        widget.onCount(++commentCount);
        setState(() => expanded.add(rootId));
        await _showReplies(rootId, target.isReply ? conversations[rootId] : null);
        return;
      }
      await _load(reset: true);
      if (!mounted) return;
      if (scroll.hasClients) {
        unawaited(scroll.animateTo(scroll.position.minScrollExtent,
            duration: const Duration(milliseconds: 260),
            curve: Curves.easeOut));
      }
    } catch (cause) {
      if (!mounted) return;
      setState(() {
        sending = false;
        composerError = _message(cause);
      });
    }
  }

  @override
  Widget build(BuildContext context) => Column(
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
            child: Row(children: [
              const Text('评论', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
              const Spacer(),
              _sortButton('likes', '按点赞数排序'),
              const Text(' | ', style: TextStyle(color: soraMuted, fontSize: 12)),
              _sortButton('time', '按时间排序'),
            ]),
          ),
          Expanded(child: _list()),
          CommentMentions(
            service: widget.service,
            controller: composer,
            focus: composerFocus,
            onNotice: widget.onNotice,
            child: _composer(),
          ),
        ],
      );

  Widget _sortButton(String value, String label) => InkWell(
    onTap: loading || more || sort == value ? null : () {
      sort = value;
      unawaited(_load(reset: true));
    },
    child: Padding(padding: const EdgeInsets.symmetric(vertical: 8),
      child: Text(label, style: TextStyle(fontSize: 12,
          color: sort == value ? soraPink : soraMuted))),
  );

  Widget _list() {
    if (loading) {
      return const Center(
          child: CircularProgressIndicator(strokeWidth: 2.4));
    }
    if (error != null && items.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(error!,
                textAlign: TextAlign.center,
                style: const TextStyle(color: soraMuted, fontSize: 13)),
            const SizedBox(height: 6),
            TextButton(
                onPressed: () => _load(reset: true),
                child: const Text('重新加载')),
          ],
        ),
      );
    }
    if (items.isEmpty) {
      return const Center(
        child: Text('还没有评论，来说两句吧。',
            style: TextStyle(color: soraMuted, fontSize: 13)),
      );
    }
    return ListView.builder(
      controller: scroll,
      padding: const EdgeInsets.only(top: 4, bottom: 10),
      itemCount: items.length + 1,
      itemBuilder: (context, index) {
        if (index == items.length) return _tail();
        final comment = items[index];
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _entry(comment),
            if (expanded.contains(comment.id) && conversations.containsKey(comment.id))
              Padding(padding: const EdgeInsets.only(left: 52),
                child: TextButton(onPressed: () => _showReplies(comment.id),
                  child: const Text('← 返回全部回复'))),
            if (expanded.contains(comment.id))
              for (final reply in replies[comment.id] ?? const <VideoComment>[])
                _entry(reply, nested: true),
            const Divider(height: 1, indent: 62, color: soraLine),
          ],
        );
      },
    );
  }

  Widget _tail() {
    if (preview) {
      return const Padding(
        padding: EdgeInsets.fromLTRB(18, 14, 18, 6),
        child: Text('登录后可查看全部评论。',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 12, color: soraMuted)),
      );
    }
    if (total > items.length || more) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(18, 10, 18, 4),
        child: TextButton(
          onPressed: more ? null : _loadMore,
          child: Text(more ? '加载中…' : '加载更多评论',
              style: const TextStyle(fontSize: 13)),
        ),
      );
    }
    return const Padding(
      padding: EdgeInsets.fromLTRB(18, 14, 18, 6),
      child: Text('已经到底啦',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 12, color: soraMuted)),
    );
  }

  Widget _entry(VideoComment comment, {bool nested = false}) {
    final liked = comment.reaction == 'like';
    final disliked = comment.reaction == 'dislike';
    final open = expanded.contains(comment.id);
    return Padding(
      padding: EdgeInsets.fromLTRB(nested ? 52 : 16, 12, 16, 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (comment.isAssistant)
            const CircleAvatar(radius: 13, backgroundColor: soraBlush,
                child: Icon(Icons.smart_toy_outlined, size: 16, color: soraPink))
          else
            _Avatar(name: comment.authorName, size: nested ? 26 : 34),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        comment.isAssistant ? 'yoho助手 · AI' : comment.authorName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: nested ? 12.5 : 13,
                          fontWeight: FontWeight.w700,
                          color: soraInk,
                        ),
                      ),
                    ),
                    Text(commentTime(comment.createdAt, DateTime.now()),
                        style: const TextStyle(
                            fontSize: 11, color: soraMuted)),
                  ],
                ),
                const SizedBox(height: 4),
                Text.rich(
                  TextSpan(children: [
                    if (comment.replyToName != null)
                      TextSpan(text: '回复${comment.replyToName}：',
                          style: const TextStyle(color: soraPink, fontWeight: FontWeight.w500)),
                    TextSpan(text: comment.body),
                  ]),
                  style: TextStyle(
                      fontSize: nested ? 13.5 : 14,
                      height: 1.45,
                      color: soraInk),
                ),
                if (comment.assistantStatus == 'pending')
                  const Text('yoho助手正在回复…', style: TextStyle(fontSize: 12, color: soraMuted)),
                const SizedBox(height: 6),
                Row(
                  children: [
                    Expanded(
                      child: !nested && comment.replyCount > 0
                          ? Align(
                              alignment: Alignment.centerLeft,
                              child: InkWell(
                                onTap: () => _expand(comment),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(vertical: 6),
                                  child: Text(open ? '收起回复' : '查看回复（${comment.replyCount}）',
                                      maxLines: 1, overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(fontSize: 12, color: soraMuted)),
                                ),
                              ),
                            )
                          : nested && comment.hasConversation && !conversations.containsKey(comment.parentId)
                              ? InkWell(
                                  onTap: () => _showReplies(comment.parentId!, comment.id),
                                  child: const Text('查看对话', style: TextStyle(fontSize: 12, color: soraMuted)))
                              : const SizedBox.shrink(),
                    ),
                    _Act(
                      icon: liked ? Icons.thumb_up_alt_rounded : Icons.thumb_up_alt_outlined,
                      count: comment.likeCount, active: liked, tooltip: '点赞',
                      onTap: () => _react(comment, 'like'),
                    ),
                    _Act(
                      icon: disliked ? Icons.thumb_down_alt_rounded : Icons.thumb_down_alt_outlined,
                      count: comment.dislikeCount, active: disliked, tooltip: '踩',
                      onTap: () => _react(comment, 'dislike'),
                    ),
                    _Act(count: 0, label: '回复', tooltip: '回复',
                        onTap: () => _reply(comment)),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _composer() {
    final target = replyTo;
    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: soraLine)),
      ),
      padding: const EdgeInsets.fromLTRB(14, 8, 12, 8),
      child: SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (target != null)
              Row(
                children: [
                  Expanded(
                    child: Text('回复${target.authorName}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                            fontSize: 11.5, color: soraMuted)),
                  ),
                  GestureDetector(
                    onTap: () => setState(() => replyTo = null),
                    child: const Padding(
                      padding: EdgeInsets.only(left: 6, right: 2),
                      child: Icon(Icons.close_rounded,
                          size: 16, color: soraMuted),
                    ),
                  ),
                ],
              ),
            Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: TextField(
                    controller: composer,
                    readOnly: sending,
                    focusNode: composerFocus,
                    minLines: 1,
                    maxLines: 4,
                    maxLength: 300,
                    textInputAction: TextInputAction.send,
                    onSubmitted: (_) => _send(),
                    style: const TextStyle(fontSize: 14),
                    decoration: InputDecoration(
                      prefixIcon: IconButton(
                        tooltip: '提及好友或 yoho助手',
                        icon: const Icon(Icons.alternate_email, size: 19, color: soraPink),
                        onPressed: sending ? null : _mention,
                      ),
                      prefixIconConstraints: const BoxConstraints(minWidth: 38, minHeight: 38),
                      hintText: target == null ? '分享你的观看感受…' : '写下你的回复…',
                      counterText: '',
                      isDense: true,
                      filled: true,
                      fillColor: soraCanvas,
                      contentPadding: const EdgeInsets.symmetric(
                          horizontal: 16, vertical: 11),
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(20),
                        borderSide: const BorderSide(color: soraLine),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(20),
                        borderSide: const BorderSide(color: soraLine),
                      ),
                      focusedBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(20),
                        borderSide: const BorderSide(color: soraPink),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                ValueListenableBuilder<TextEditingValue>(
                  valueListenable: composer,
                  builder: (context, value, _) {
                    final ready = value.text.trim().isNotEmpty && !sending;
                    return SizedBox(
                      width: 42,
                      height: 42,
                      child: Material(
                        color: ready ? soraPink : soraLine,
                        shape: const CircleBorder(),
                        child: InkWell(
                          customBorder: const CircleBorder(),
                          onTap: ready ? _send : null,
                          child: sending
                              ? const Padding(
                                  padding: EdgeInsets.all(12),
                                  child: CircularProgressIndicator(
                                      strokeWidth: 2, color: Colors.white),
                                )
                              : Icon(Icons.send_rounded,
                                  size: 19,
                                  color: ready ? Colors.white : soraMuted),
                        ),
                      ),
                    );
                  },
                ),
              ],
            ),
            if (composerError != null)
              Padding(
                padding: const EdgeInsets.only(top: 6, left: 4),
                child: Text(composerError!,
                    style:
                        const TextStyle(fontSize: 11.5, color: soraPink)),
              ),
          ],
        ),
      ),
    );
  }

}

String commentTime(DateTime time, DateTime now) {
  final span = now.difference(time);
  if (span.inMinutes < 1) return '刚刚';
  if (span.inHours < 1) return '${span.inMinutes}分钟前';
  if (span.inDays < 1) return '${span.inHours}小时前';
  if (span <= const Duration(days: 3)) return '${span.inDays}天前';
  String pad(int n) => n.toString().padLeft(2, '0');
  final local = time.toLocal();
  return '${local.year}-${pad(local.month)}-${pad(local.day)} ${pad(local.hour)}:${pad(local.minute)}';
}

class _Act extends StatelessWidget {
  const _Act({
    this.icon,
    required this.count,
    required this.onTap,
    required this.tooltip,
    this.label,
    this.active = false,
  });

  final IconData? icon;
  final int count;
  final String? label;
  final bool active;
  final String tooltip;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final color = active ? soraPink : soraMuted;
    return Tooltip(
      message: tooltip,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(8),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 9),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (icon != null) Icon(icon, size: 16, color: color),
              if (label != null) ...[
                Text(label!,
                    style: TextStyle(fontSize: 11.5, color: color)),
              ] else if (count > 0) ...[
                const SizedBox(width: 4),
                Text('$count',
                    style: TextStyle(fontSize: 11.5, color: color)),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _Avatar extends StatelessWidget {
  const _Avatar({required this.name, required this.size});

  final String name;
  final double size;

  @override
  Widget build(BuildContext context) {
    final letter = name.characters.isEmpty ? '?' : name.characters.first;
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: const BoxDecoration(
        shape: BoxShape.circle,
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xffffe4ed), Color(0xffece6ff)],
        ),
      ),
      child: Text(
        letter,
        style: TextStyle(
          fontSize: size * 0.42,
          fontWeight: FontWeight.w700,
          color: soraPink,
        ),
      ),
    );
  }
}
