import 'package:flutter/material.dart';

import '../../common/page_status.dart';
import '../../core/api_client.dart';
import '../../core/app_theme.dart';
import '../../models/inbox.dart';
import '../../providers/session_controller.dart';
import '../../services/soraplay_service.dart';
import '../watch_together/watch_together_screen.dart';

class MessagesScreen extends StatelessWidget {
  const MessagesScreen({
    super.key,
    required this.service,
    required this.session,
    required this.openProfile,
  });

  final SoraPlayService service;
  final SessionController session;
  final VoidCallback openProfile;

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
        valueListenable: session,
        builder: (context, account, _) => account == null
            ? PageStatus(
                icon: Icons.chat_bubble_outline,
                title: '登录后查看消息',
                detail: '私信与投稿审核通知会显示在这里。',
                action: FilledButton(
                    onPressed: openProfile, child: const Text('登录查看消息')),
              )
            : _Inbox(
                key: ValueKey(account.uid), service: service, uid: account.uid),
      );
}

class _Inbox extends StatefulWidget {
  const _Inbox({super.key, required this.service, required this.uid});

  final SoraPlayService service;
  final String uid;

  @override
  State<_Inbox> createState() => _InboxState();
}

class _InboxState extends State<_Inbox> {
  bool reviews = false;
  int revision = 0;
  final readNotices = <String>{};

  Future<void> _openThread(ChatPeer peer) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (context) =>
          _Thread(service: widget.service, peer: peer, uid: widget.uid),
    ));
    if (mounted) setState(() => revision++);
  }

  void _openNotice(ReviewNotice notice) {
    showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(notice.approved ? '投稿已通过审核' : '投稿未通过审核'),
        content: Text(notice.approved
            ? '《${notice.title}》已发布。'
            : '《${notice.title}》涉及违规内容，请调整后重新发布。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('关闭'),
          ),
        ],
      ),
    );
    if (!notice.read && !readNotices.contains(notice.id)) {
      _markNotice(notice.id);
    }
  }

  Future<void> _markNotice(String id) async {
    try {
      await widget.service.readReviewNotice(id);
      if (mounted) setState(() => readNotices.add(id));
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
      }
    }
  }

  @override
  Widget build(BuildContext context) => Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 720),
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(18, 8, 18, 8),
                child: SizedBox(
                  width: double.infinity,
                  child: SegmentedButton<bool>(
                    showSelectedIcon: false,
                    segments: const [
                      ButtonSegment(
                          value: false,
                          icon: Icon(Icons.forum_outlined),
                          label: Text('私信')),
                      ButtonSegment(
                          value: true,
                          icon: Icon(Icons.notifications_outlined),
                          label: Text('审核通知')),
                    ],
                    selected: {reviews},
                    onSelectionChanged: (selection) =>
                        setState(() => reviews = selection.single),
                  ),
                ),
              ),
              Expanded(
                child: reviews
                    ? _InboxList<ReviewNotice>(
                        load: widget.service.reviewNotices,
                        emptyTitle: '暂无审核通知',
                        item: (notice) => _InboxTile(
                          leading: CircleAvatar(
                            backgroundColor: soraBlush,
                            foregroundColor: soraPink,
                            child: Icon(notice.approved
                                ? Icons.check_rounded
                                : Icons.info_outline_rounded),
                          ),
                          title: notice.approved ? '投稿已发布' : '投稿未通过审核',
                          subtitle: notice.title,
                          timestamp: notice.timestamp,
                          unread:
                              !notice.read && !readNotices.contains(notice.id),
                          onTap: () => _openNotice(notice),
                        ),
                      )
                    : _InboxList<InboxConversation>(
                        key: ValueKey(revision),
                        load: widget.service.conversations,
                        emptyTitle: '暂无私信',
                        item: (entry) => _InboxTile(
                          leading: CircleAvatar(
                            backgroundColor: soraBlush,
                            foregroundColor: soraPink,
                            foregroundImage: entry.peer.avatar == null
                                ? null
                                : NetworkImage(widget.service
                                    .assetUrl(entry.peer.avatar!)),
                            child: Text(
                                entry.peer.name.characters.firstOrNull ?? 'S'),
                          ),
                          title: entry.peer.name,
                          subtitle: entry.latest.body,
                          timestamp: entry.latest.timestamp,
                          onTap: () => _openThread(entry.peer),
                        ),
                      ),
              ),
            ],
          ),
        ),
      );
}

class _InboxTile extends StatelessWidget {
  const _InboxTile({
    required this.leading,
    required this.title,
    required this.subtitle,
    required this.timestamp,
    required this.onTap,
    this.unread = false,
  });

  final Widget leading;
  final String title;
  final String subtitle;
  final DateTime timestamp;
  final VoidCallback onTap;
  final bool unread;

  @override
  Widget build(BuildContext context) => Card(
        margin: const EdgeInsets.only(bottom: 8),
        color: Colors.white,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: soraLine),
        ),
        child: ListTile(
          leading: leading,
          title: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis),
          subtitle:
              Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis),
          trailing: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                '${timestamp.month}月${timestamp.day}日',
                style: const TextStyle(color: soraMuted, fontSize: 11),
              ),
              if (unread)
                const Padding(
                  padding: EdgeInsets.only(top: 5),
                  child: Icon(Icons.circle, color: soraPink, size: 8),
                ),
            ],
          ),
          onTap: onTap,
        ),
      );
}

class _InboxList<T> extends StatefulWidget {
  const _InboxList({
    super.key,
    required this.load,
    required this.emptyTitle,
    required this.item,
    this.reverse = false,
  });

  final Future<({List<T> items, bool hasMore})> Function(int page) load;
  final String emptyTitle;
  final Widget Function(T item) item;
  final bool reverse;

  @override
  State<_InboxList<T>> createState() => _InboxListState<T>();
}

class _InboxListState<T> extends State<_InboxList<T>> {
  final items = <T>[];
  bool hasMore = false;
  bool loading = true;
  Object? error;
  int page = 0;
  int requestedPage = 1;

  @override
  void initState() {
    super.initState();
    _load(1);
  }

  Future<void> _load(int nextPage) async {
    setState(() {
      requestedPage = nextPage;
      loading = true;
      error = null;
    });
    try {
      final result = await widget.load(nextPage);
      if (!mounted) return;
      setState(() {
        page = nextPage;
        hasMore = result.hasMore;
        if (page == 1) items.clear();
        items.addAll(result.items);
      });
    } catch (failure) {
      if (mounted) setState(() => error = failure);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty && loading) {
      return const Center(child: CircularProgressIndicator());
    }
    return RefreshIndicator(
      onRefresh: () => loading ? Future.value() : _load(1),
      child: ListView(
        reverse: widget.reverse && items.isNotEmpty,
        padding: const EdgeInsets.fromLTRB(18, 10, 18, 24),
        physics: const AlwaysScrollableScrollPhysics(),
        children: [
          for (final item in items) widget.item(item),
          if (error != null)
            PageStatus(
              icon: Icons.cloud_off_outlined,
              title: '消息加载失败',
              detail: error.toString(),
              action: OutlinedButton(
                onPressed: () => _load(requestedPage),
                child: const Text('重试'),
              ),
            )
          else if (items.isEmpty)
            PageStatus(
                icon: Icons.mark_chat_read_outlined, title: widget.emptyTitle)
          else if (hasMore)
            Center(
              child: TextButton(
                onPressed: loading ? null : () => _load(page + 1),
                child: Text(loading ? '正在加载' : '加载更多'),
              ),
            ),
        ],
      ),
    );
  }
}

class _Thread extends StatefulWidget {
  const _Thread({required this.service, required this.peer, required this.uid});

  final SoraPlayService service;
  final ChatPeer peer;
  final String uid;

  @override
  State<_Thread> createState() => _ThreadState();
}

class _ThreadState extends State<_Thread> {
  final input = TextEditingController();
  bool sending = false;
  int revision = 0;

  @override
  void dispose() {
    input.dispose();
    super.dispose();
  }

  Future<({List<DirectMessage> items, bool hasMore})> _load(int page) async {
    final result = await widget.service.conversation(widget.peer.uid, page);
    final newestFirst = result.items.reversed.toList();
    if (page == 1) {
      final incoming =
          newestFirst.where((item) => item.senderUid != widget.uid);
      if (incoming.isNotEmpty) {
        widget.service
            .readConversation(widget.peer.uid, incoming.first.id)
            .catchError((Object _) {});
      }
    }
    return (items: newestFirst, hasMore: result.hasMore);
  }

  Future<void> _send() async {
    final text = input.text.trim();
    if (text.isEmpty || sending) return;
    setState(() => sending = true);
    try {
      await widget.service.sendDirectMessage(widget.peer.uid, text);
      if (!mounted) return;
      input.clear();
      setState(() => revision++);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => sending = false);
    }
  }

  void _openInvitation(String path) {
    final room =
        RegExp(r'^/cinema/[^/]+/([a-f0-9-]{36})$', caseSensitive: false)
            .firstMatch(path)
            ?.group(1);
    if (room == null) return;
    Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (context) =>
          WatchTogetherScreen(service: widget.service, roomId: room),
    ));
  }

  Widget _bubble(DirectMessage item) {
    final mine = item.senderUid == widget.uid;
    final invitation = item.cinemaPath;
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: const BoxConstraints(maxWidth: 320),
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          color: mine ? soraBlush : Colors.white,
          border: Border.all(color: soraLine),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(item.body),
            if (invitation != null)
              TextButton(
                onPressed: () => _openInvitation(invitation),
                child: const Text('查看一起看邀请'),
              ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.peer.name)),
        body: SafeArea(
          top: false,
          child: Column(
            children: [
              Expanded(
                child: _InboxList<DirectMessage>(
                  key: ValueKey(revision),
                  load: _load,
                  emptyTitle: '暂无聊天记录',
                  reverse: true,
                  item: _bubble,
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 6, 12, 10),
                child: Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: input,
                        enabled: !sending,
                        textInputAction: TextInputAction.send,
                        onSubmitted: (_) => _send(),
                        maxLength: 2000,
                        decoration: const InputDecoration(
                          hintText: '输入消息',
                          counterText: '',
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    IconButton.filled(
                      tooltip: '发送',
                      onPressed: sending ? null : _send,
                      icon: const Icon(Icons.send_rounded),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      );
}
