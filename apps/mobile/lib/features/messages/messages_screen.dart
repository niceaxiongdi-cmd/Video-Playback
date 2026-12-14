import 'dart:async';
import 'yoho_screen.dart';
import 'dart:io';
import 'package:flutter/services.dart';
import '../../common/video_tile.dart';
import '../player/player_screen.dart';
import 'package:flutter/material.dart';

import '../../common/page_status.dart';
import '../../core/api_client.dart';
import '../../core/app_theme.dart';
import '../../models/inbox.dart';
import '../../providers/session_controller.dart';
import '../../providers/inbox_controller.dart';
import '../../services/soraplay_service.dart';
import '../watch_together/watch_together_screen.dart';

class MessagesScreen extends StatelessWidget {
  const MessagesScreen({
    super.key,
    required this.service,
    required this.session,
    required this.inbox,
    required this.openProfile,
  });

  final SoraPlayService service;
  final SessionController session;
  final InboxController inbox;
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
                inbox: inbox,
                key: ValueKey(account.uid),
                service: service,
                uid: account.uid),
      );
}

class _Inbox extends StatefulWidget {
  const _Inbox(
      {super.key,
      required this.service,
      required this.uid,
      required this.inbox});

  final InboxController inbox;

  final SoraPlayService service;
  final String uid;

  @override
  State<_Inbox> createState() => _InboxState();
}

class _InboxState extends State<_Inbox> {
  bool reviews = false;
  final readNotices = <String>{};

  Future<void> _openThread(ChatPeer peer) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (context) => _Thread(
          service: widget.service,
          peer: peer,
          uid: widget.uid,
          inbox: widget.inbox),
    ));
    if (mounted) widget.inbox.refreshDirect();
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
      if (mounted) {
        setState(() => readNotices.add(id));
        widget.inbox.refreshCount();
      }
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
              if (!reviews)
                ListTile(
                  leading: const CircleAvatar(
                    backgroundColor: soraBlush,
                    foregroundColor: soraPink,
                    child: Icon(Icons.smart_toy_outlined),
                  ),
                  title: const Text('yoho助手'),
                  subtitle: const Text('AI 智能助手 · 测试中'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (_) => YohoScreen(service: widget.service),
                  )),
                ),
              Expanded(
                child: reviews
                    ? _InboxList<ReviewNotice>(
                        updates: widget.inbox.reviews,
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
                        updates: widget.inbox.conversations,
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
                          unread: entry.unread > 0,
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
                  child: Icon(Icons.circle, color: Color(0xffd62042), size: 9),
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
    required this.updates,
    this.reverse = false,
  });

  final Future<({List<T> items, bool hasMore})> Function(int page) load;
  final String emptyTitle;
  final Widget Function(T item) item;
  final bool reverse;
  final Listenable updates;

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
  bool pending = false;

  @override
  void initState() {
    super.initState();
    widget.updates.addListener(_refresh);
    _load(1);
  }

  @override
  void dispose() {
    widget.updates.removeListener(_refresh);
    super.dispose();
  }

  void _refresh() {
    if (loading) {
      pending = true;
    } else {
      _load(1);
    }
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
      if (mounted) {
        setState(() => loading = false);
        if (pending) {
          pending = false;
          _refresh();
        }
      }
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
  const _Thread(
      {required this.service,
      required this.peer,
      required this.uid,
      required this.inbox});

  final InboxController inbox;

  final SoraPlayService service;
  final ChatPeer peer;
  final String uid;

  @override
  State<_Thread> createState() => _ThreadState();
}

class _ThreadState extends State<_Thread> {
  final input = TextEditingController();
  bool sending = false;
  String? lastRead;

  static const native = MethodChannel('soraplay/chat');
  static const picker = MethodChannel('soraplay/video-picker');
  static const kinds = {'[图片]': 'image', '[视频]': 'video', '[语音]': 'voice'};
  final files = <String, Future<File>>{};
  final transcripts = <String, String>{};
  Directory? folder;
  Timer? timer;
  bool voice = false,
      more = false,
      recording = false,
      starting = false,
      cancel = false;
  int? pointer;
  String? playing, recognizing;
  int playbackRequest = 0;
  String? requestedVoice;
  final measuredSeconds = <String, int>{};

  @override
  void dispose() {
    timer?.cancel();
    playbackRequest++;
    if (playing != null || recording || starting || recognizing != null) {
      unawaited(native.invokeMethod<void>('stop'));
    }
    final dir = folder;
    if (dir != null) {
      unawaited(
          dir.delete(recursive: true).then<void>((_) {}).catchError((_) {}));
    }
    input.dispose();
    super.dispose();
  }

  void notice(Object e) {
    if (!mounted) return;
    final message = e is PlatformException
        ? e.message
        : e is ApiException
            ? e.message
            : e is String
                ? e
                : '操作失败，请重试';
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message ?? '操作失败')));
  }

  Future<File> fileFor(DirectMessage item) {
    folder ??= Directory.systemTemp.createTempSync('sora-chat-');
    return files.putIfAbsent(
        item.id,
        () => widget.service
                .attachment(item.id, folder!)
                .catchError((Object error) {
              files.remove(item.id);
              throw error;
            }));
  }

  Future<bool> confirm(String title, String detail, String action) async =>
      await showDialog<bool>(
          context: context,
          builder: (ctx) =>
              AlertDialog(title: Text(title), content: Text(detail), actions: [
                TextButton(
                    onPressed: () => Navigator.pop(ctx),
                    child: const Text('取消')),
                FilledButton(
                    onPressed: () => Navigator.pop(ctx, true),
                    child: Text(action))
              ])) ??
      false;

  Future<void> deliver(
      {String? uid, String? text, File? file, String? kind}) async {
    if (!mounted || sending) return;
    final target = uid ?? widget.peer.uid;
    setState(() {
      sending = true;
      more = false;
    });
    try {
      if (file != null) {
        await widget.service.sendAttachment(target, kind!, file);
      } else {
        await widget.service.sendDirectMessage(target, text!);
      }
      if (!mounted) return;
      if (uid != null) notice('已转发');
      widget.inbox.history.value++;
      widget.inbox.refreshDirect();
    } catch (e) {
      notice(e);
    } finally {
      if (mounted) setState(() => sending = false);
    }
  }

  Future<void> pick(String kind) async {
    File? selected;
    try {
      final data = await picker.invokeMapMethod<String, String>(
          kind == 'image' ? 'pickCover' : 'pick');
      if (data == null) return;
      selected = File(data['path']!);
      if (!mounted ||
          !await confirm('发送给 ${widget.peer.name}', data['name']!, '发送')) {
        return;
      }
      await deliver(file: selected, kind: kind);
    } catch (e) {
      notice(e);
    } finally {
      if (selected != null && await selected.exists()) await selected.delete();
    }
  }

  Future<void> location() async {
    try {
      if (await native.invokeMethod<bool>('gps') != true) {
        notice('请允许访问位置');
        return;
      }
      notice('正在定位…');
      final point = await native.invokeListMethod<double>('location');
      if (!mounted || point == null) return;
      final coords = point.map((v) => v.toStringAsFixed(6)).join(',');
      ScaffoldMessenger.of(context).hideCurrentSnackBar();
      if (await confirm(
          '发送当前位置给 ${widget.peer.name}', '纬度、经度  $coords', '发送')) {
        await deliver(text: '[位置] $coords');
      }
    } catch (e) {
      notice(e);
    }
  }

  Future<void> begin(int id) async {
    if (sending || starting || recording || recognizing != null) return;
    starting = true;
    pointer = id;
    try {
      if (await native.invokeMethod<bool>('mic') != true) {
        notice('请在系统设置中允许使用麦克风');
        return;
      }
      if (!mounted ||
          pointer != id ||
          WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) {
        notice('请再次按住说话');
        return;
      }
      await native.invokeMethod<void>('start');
      if (!mounted || pointer != id) {
        await native.invokeMethod<void>('cancel');
        return;
      }
      setState(() {
        cancel = false;
        recording = true;
      });
      timer = Timer(const Duration(seconds: 60), () => finish(id));
    } catch (e) {
      notice(e);
    } finally {
      starting = false;
    }
  }

  Future<void> finish(int id, {bool discard = false}) async {
    if (pointer != id) return;
    pointer = null;
    if (!recording) return;
    timer?.cancel();
    setState(() => recording = false);
    try {
      if (discard || cancel) {
        await native.invokeMethod<void>('cancel');
        return;
      }
      final path = await native.invokeMethod<String>('finish');
      if (path == null) {
        notice('录音时间太短或录音已中断');
        return;
      }
      final recordingFile = File(path);
      try {
        await deliver(file: recordingFile, kind: 'voice');
      } finally {
        await recordingFile.delete();
      }
    } catch (e) {
      notice(e);
    }
  }

  Future<void> open(DirectMessage item) async {
    final kind = kinds[item.body];
    try {
      if (kind == null) {
        final point = RegExp(r'^\[位置\] (-?\d{1,2}\.\d+,-?\d{1,3}\.\d+)$')
            .firstMatch(item.body);
        if (point != null) {
          await native.invokeMethod<void>('map', point.group(1));
        }
        return;
      }
      if (kind == 'voice') {
        await playVoice(item);
        return;
      }
      final file = await fileFor(item);
      if (!mounted) return;
      if (kind == 'image') {
        await showDialog<void>(
            context: context,
            builder: (ctx) => Dialog.fullscreen(
                backgroundColor: Colors.black,
                child: Stack(children: [
                  Positioned.fill(
                      child: InteractiveViewer(
                          child: Image.file(file,
                              fit: BoxFit.contain,
                              errorBuilder: (_, __, ___) => const Center(
                                  child: Text('图片无法显示',
                                      style:
                                          TextStyle(color: Colors.white)))))),
                  SafeArea(
                      child: CloseButton(
                          color: Colors.white,
                          onPressed: () => Navigator.pop(ctx)))
                ])));
      } else if (kind == 'video') {
        await native.invokeMethod<void>('video', file.path);
      }
    } catch (e) {
      notice(e);
    }
  }

  Future<void> playVoice(DirectMessage item) async {
    final request = ++playbackRequest;
    final stop = requestedVoice == item.id;
    final active = playing != null;
    requestedVoice = stop ? null : item.id;
    setState(() => playing = null);
    try {
      if (active) await native.invokeMethod<void>('stopAudio');
      if (stop || !mounted || request != playbackRequest) return;
      final file = await fileFor(item);
      final size = await file.length();
      if (!mounted || request != playbackRequest) return;
      setState(() {
        measuredSeconds[item.id] = ((size - 44) / 32000).round().clamp(1, 66);
        playing = item.id;
      });
      await native.invokeMethod<void>('play', file.path);
    } finally {
      if (mounted && request == playbackRequest) {
        requestedVoice = null;
        setState(() => playing = null);
      }
    }
  }

  Future<void> transcribe(DirectMessage item) async {
    if (recognizing != null) return;
    if (!await confirm('语音转文字', '调用系统中文识别服务，优先离线识别。部分设备可能联网处理录音。', '转文字') ||
        !mounted) return;
    setState(() => recognizing = item.id);
    try {
      if (await native.invokeMethod<bool>('mic') != true) {
        notice('系统识别需要麦克风权限');
        return;
      }
      final file = await fileFor(item);
      if (!mounted) return;
      final text = await native.invokeMethod<String>('transcribe', file.path);
      if (mounted && text != null) transcripts[item.id] = text;
    } catch (e) {
      notice(e);
    } finally {
      if (mounted) setState(() => recognizing = null);
    }
  }

  Future<void> actions(DirectMessage item) async {
    final isVoice = item.body == '[语音]';
    final action = await showModalBottomSheet<String>(
        context: context,
        showDragHandle: true,
        builder: (ctx) => SafeArea(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
              if (isVoice)
                ListTile(
                    leading: const Icon(Icons.transcribe),
                    title: const Text('转文字'),
                    onTap: () => Navigator.pop(ctx, 'asr')),
              if (kinds[item.body] == null || isVoice)
                ListTile(
                    leading: const Icon(Icons.copy),
                    title: Text(isVoice ? '复制文字' : '复制'),
                    onTap: () => Navigator.pop(ctx, 'copy')),
              ListTile(
                  leading: const Icon(Icons.forward),
                  title: const Text('转发'),
                  onTap: () => Navigator.pop(ctx, 'forward'))
            ])));
    if (!mounted || action == null) return;
    if (action == 'asr') {
      await transcribe(item);
      return;
    }
    if (action == 'copy') {
      if (isVoice && transcripts[item.id] == null) await transcribe(item);
      final text = isVoice ? transcripts[item.id] : item.body;
      if (text != null) {
        await Clipboard.setData(ClipboardData(text: text));
        notice('已复制');
      }
      return;
    }
    final target = await showModalBottomSheet<ChatPeer>(
        context: context,
        showDragHandle: true,
        builder: (ctx) => SafeArea(
                child: Column(children: [
              const Text('转发给',
                  style: TextStyle(fontWeight: FontWeight.bold, fontSize: 18)),
              Expanded(
                  child: _InboxList<InboxConversation>(
                      updates: widget.inbox.conversations,
                      load: widget.service.conversations,
                      emptyTitle: '暂无会话',
                      item: (row) => ListTile(
                          leading: avatar(row.peer),
                          title: Text(row.peer.name),
                          subtitle: Text('UID ${row.peer.uid}'),
                          onTap: () => Navigator.pop(ctx, row.peer))))
            ])));
    if (target == null ||
        !mounted ||
        !await confirm('转发给 ${target.name}', item.body, '转发') ||
        !mounted) return;
    try {
      final kind = kinds[item.body];
      await deliver(
          uid: target.uid,
          text: item.body,
          kind: kind,
          file: kind == null ? null : await fileFor(item));
    } catch (e) {
      notice(e);
    }
  }

  Future<({List<DirectMessage> items, bool hasMore})> _load(int page) async {
    final result = await widget.service.conversation(widget.peer.uid, page);
    final newestFirst = result.items.reversed.toList();
    if (page == 1 &&
        mounted &&
        ModalRoute.of(context)?.isCurrent == true &&
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) {
      final incoming =
          newestFirst.where((item) => item.senderUid != widget.uid);
      if (incoming.isNotEmpty && lastRead != incoming.first.id) {
        _markRead(incoming.first.id);
      }
    }
    return (items: newestFirst, hasMore: result.hasMore);
  }

  Future<void> _markRead(String id) async {
    lastRead = id;
    try {
      await widget.service.readConversation(widget.peer.uid, id);
      if (mounted && widget.inbox.session.value?.uid == widget.uid) {
        widget.inbox.refreshDirect();
      }
    } on ApiException {
      if (lastRead == id) lastRead = null;
    }
  }

  Future<void> _send() async {
    final text = input.text.trim();
    if (text.isEmpty || sending) return;
    setState(() => sending = true);
    try {
      await widget.service.sendDirectMessage(widget.peer.uid, text);
      if (!mounted) return;
      input.clear();
      widget.inbox.history.value++;
      widget.inbox.refreshDirect();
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

  Widget avatar(ChatPeer peer, {double radius = 18}) => CircleAvatar(
      radius: radius,
      backgroundColor: soraBlush,
      foregroundColor: soraPink,
      foregroundImage: peer.avatar == null || peer.avatar!.isEmpty
          ? null
          : NetworkImage(widget.service.assetUrl(peer.avatar!)),
      child: Text(peer.name.characters.take(1).toString().toUpperCase()));

  void profile(ChatPeer peer) {
    final service = widget.service;
    var data = service.profileByUid(peer.uid);
    final uploads = service.publicUploads(peer.uid, peer.name);
    Navigator.push(
        context,
        MaterialPageRoute<void>(
            builder: (ctx) => Scaffold(
                appBar: AppBar(title: const Text('用户主页')),
                body: SafeArea(
                    child: StatefulBuilder(
                        builder: (ctx, rebuild) => FutureBuilder(
                            future: data,
                            builder: (ctx, s) {
                              if (s.hasError) {
                                return Center(
                                    child: TextButton(
                                        onPressed: () => rebuild(() => data =
                                            service.profileByUid(peer.uid)),
                                        child: const Text('重新加载主页')));
                              }
                              final person = s.data;
                              if (person == null) {
                                return const Center(
                                    child: CircularProgressIndicator());
                              }
                              return ListView(
                                  padding: const EdgeInsets.all(20),
                                  children: [
                                    Center(
                                        child: avatar(
                                            ChatPeer(
                                                uid: person.uid,
                                                name: person.name,
                                                avatar: person.avatar),
                                            radius: 40)),
                                    const SizedBox(height: 12),
                                    Center(
                                        child: Text(person.name,
                                            style: Theme.of(ctx)
                                                .textTheme
                                                .titleLarge)),
                                    Center(
                                        child: Text(
                                            'UID ${person.uid}  ·  ${person.followers} 粉丝',
                                            style: const TextStyle(
                                                color: soraMuted))),
                                    if (person.bio.isNotEmpty)
                                      Padding(
                                          padding: const EdgeInsets.all(12),
                                          child: Text(person.bio,
                                              textAlign: TextAlign.center)),
                                    if (person.uid != widget.uid)
                                      Center(
                                          child: OutlinedButton(
                                              onPressed: s.connectionState ==
                                                      ConnectionState.waiting
                                                  ? null
                                                  : () async {
                                                      try {
                                                        final next = await service
                                                            .followUser(
                                                                person.uid,
                                                                !person
                                                                    .followed);
                                                        if (ctx.mounted) {
                                                          rebuild(() => data =
                                                              Future.value(
                                                                  next));
                                                        }
                                                      } catch (e) {
                                                        notice(e);
                                                      }
                                                    },
                                              child: Text(person.followed
                                                  ? '已关注'
                                                  : '+ 关注'))),
                                    const Divider(height: 32),
                                    const Text('公开投稿',
                                        style: TextStyle(
                                            fontWeight: FontWeight.bold,
                                            fontSize: 18)),
                                    const SizedBox(height: 12),
                                    FutureBuilder(
                                        future: uploads,
                                        builder: (ctx, s) {
                                          if (s.hasError) {
                                            return const Text('投稿加载失败');
                                          }
                                          if (!s.hasData) {
                                            return const LinearProgressIndicator();
                                          }
                                          if (s.data!.isEmpty) {
                                            return const Text('暂无公开投稿');
                                          }
                                          return Column(children: [
                                            for (final v in s.data!)
                                              VideoTile(
                                                  video: v,
                                                  service: service,
                                                  onTap: () => Navigator.push(
                                                      ctx,
                                                      MaterialPageRoute(
                                                          builder: (_) =>
                                                              PlayerScreen(
                                                                  video: v,
                                                                  service:
                                                                      service))))
                                          ]);
                                        })
                                  ]);
                            }))))));
  }

  Widget content(DirectMessage item) {
    final kind = kinds[item.body];
    if (kind == 'image') {
      return FutureBuilder(
          future: fileFor(item),
          builder: (_, s) {
            if (s.hasError) return const Text('图片加载失败，点按重试');
            if (!s.hasData) {
              return const SizedBox(
                  width: 128,
                  height: 64,
                  child: Center(child: CircularProgressIndicator()));
            }
            return ClipRRect(
                borderRadius: BorderRadius.circular(10),
                child: Image.file(s.data!,
                    width: 168,
                    height: 146,
                    fit: BoxFit.cover,
                    cacheWidth: 480,
                    errorBuilder: (_, __, ___) => const Text('无法预览图片')));
          });
    }
    if (kind == 'voice') {
      return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        VoiceIndicator(
            playing: playing == item.id,
            seconds: item.voiceSeconds ?? measuredSeconds[item.id]),
        if (recognizing == item.id) const Text('正在转文字…'),
        if (transcripts[item.id] != null) Text(transcripts[item.id]!)
      ]);
    }
    if (kind == 'video') {
      return const Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(Icons.play_circle_fill, color: soraPink),
        Text('  播放视频')
      ]);
    }
    if (item.body.startsWith('[位置] ')) {
      return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Row(
            mainAxisSize: MainAxisSize.min,
            children: [Icon(Icons.place, color: soraPink), Text('  位置')]),
        Text(item.body.substring(5))
      ]);
    }
    return Text(item.body);
  }

  Widget _bubble(DirectMessage item) {
    final mine = item.senderUid == widget.uid;
    final me = widget.inbox.session.value;
    final peer = mine
        ? ChatPeer(uid: widget.uid, name: me?.name ?? '我', avatar: me?.avatar)
        : widget.peer;
    final invitation = item.cinemaPath;
    return Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: Row(
            textDirection: mine ? TextDirection.rtl : TextDirection.ltr,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              InkWell(onTap: () => profile(peer), child: avatar(peer)),
              const SizedBox(width: 8),
              Flexible(
                  child: GestureDetector(
                      onLongPress: () => actions(item),
                      onTap: () => open(item),
                      child: Container(
                          constraints: BoxConstraints(
                              maxWidth: MediaQuery.sizeOf(context).width * .68),
                          padding: const EdgeInsets.symmetric(
                              horizontal: 13, vertical: 10),
                          decoration: BoxDecoration(
                              color: mine ? soraBlush : Colors.white,
                              border: Border.all(color: soraLine),
                              borderRadius: BorderRadius.circular(15)),
                          child: Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                content(item),
                                if (invitation != null)
                                  TextButton(
                                      onPressed: () =>
                                          _openInvitation(invitation),
                                      child: const Text('查看一起看邀请'))
                              ]))))
            ]));
  }

  Widget tool(String title, IconData icon, VoidCallback action) => Expanded(
      child: TextButton(
          onPressed: sending ? null : action,
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            CircleAvatar(
                radius: 24,
                backgroundColor: Colors.white,
                child: Icon(icon, color: soraPink)),
            const SizedBox(height: 6),
            Text(title)
          ])));

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          titleSpacing: 0,
          title: InkWell(
              onTap: () => profile(widget.peer),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                avatar(widget.peer),
                const SizedBox(width: 10),
                Flexible(
                    child: Text(widget.peer.name,
                        maxLines: 1, overflow: TextOverflow.ellipsis))
              ]))),
      body: SafeArea(
          top: false,
          child: Column(children: [
            Expanded(
                child: _InboxList<DirectMessage>(
                    updates: widget.inbox.history,
                    load: _load,
                    emptyTitle: '暂无聊天记录',
                    reverse: true,
                    item: _bubble)),
            if (sending) const LinearProgressIndicator(),
            if (recording)
              Padding(
                  padding: const EdgeInsets.all(12),
                  child: Text(cancel ? '松开取消' : '正在录音 · 上滑取消 · 最长 60 秒',
                      style: const TextStyle(color: soraPink))),
            Padding(
                padding: const EdgeInsets.fromLTRB(2, 6, 8, 10),
                child: Row(children: [
                  IconButton(
                      tooltip: voice ? '键盘输入' : '语音输入',
                      onPressed: recording || sending
                          ? null
                          : () {
                              FocusScope.of(context).unfocus();
                              setState(() {
                                voice = !voice;
                                more = false;
                              });
                            },
                      icon: Icon(voice
                          ? Icons.keyboard_alt_outlined
                          : Icons.mic_none_rounded)),
                  Expanded(
                      child: voice
                          ? Listener(
                              onPointerDown: (e) => begin(e.pointer),
                              onPointerMove: (e) {
                                if (recording &&
                                    pointer == e.pointer &&
                                    cancel != (e.localPosition.dy < -25)) {
                                  setState(
                                      () => cancel = e.localPosition.dy < -25);
                                }
                              },
                              onPointerUp: (e) => finish(e.pointer),
                              onPointerCancel: (e) =>
                                  finish(e.pointer, discard: true),
                              child: Container(
                                  height: 46,
                                  alignment: Alignment.center,
                                  decoration: BoxDecoration(
                                      color:
                                          recording ? soraBlush : Colors.white,
                                      border: Border.all(color: soraLine),
                                      borderRadius: BorderRadius.circular(16)),
                                  child: Text(
                                      recording
                                          ? (cancel ? '松开取消' : '松开发送')
                                          : '按住说话',
                                      style: const TextStyle(
                                          fontWeight: FontWeight.bold))))
                          : TextField(
                              controller: input,
                              enabled: !sending,
                              textInputAction: TextInputAction.send,
                              onTap: () => setState(() => more = false),
                              onSubmitted: (_) => _send(),
                              maxLength: 2000,
                              decoration: const InputDecoration(
                                  hintText: '输入消息',
                                  isDense: true,
                                  counterText: ''))),
                  IconButton(
                      tooltip: '更多功能',
                      onPressed: recording || sending
                          ? null
                          : () {
                              FocusScope.of(context).unfocus();
                              setState(() => more = !more);
                            },
                      icon: Icon(more
                          ? Icons.cancel_outlined
                          : Icons.add_circle_outline)),
                  IconButton.filled(
                      tooltip: '发送',
                      onPressed: sending || voice ? null : _send,
                      icon: const Icon(Icons.send_rounded))
                ])),
            if (more)
              Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: Row(children: [
                    tool('图片', Icons.image_outlined, () => pick('image')),
                    tool('视频', Icons.videocam_outlined, () => pick('video')),
                    tool('位置', Icons.location_on_outlined, location)
                  ]))
          ])));
}

class VoiceIndicator extends StatefulWidget {
  const VoiceIndicator(
      {super.key, required this.playing, required this.seconds});
  final bool playing;
  final int? seconds;
  @override
  State<VoiceIndicator> createState() => _VoiceIndicatorState();
}

class _VoiceIndicatorState extends State<VoiceIndicator>
    with SingleTickerProviderStateMixin {
  late final pulse = AnimationController(
      vsync: this, duration: const Duration(milliseconds: 900));
  @override
  void initState() {
    super.initState();
    if (widget.playing) pulse.repeat();
  }

  @override
  void didUpdateWidget(VoiceIndicator oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.playing == widget.playing) return;
    if (widget.playing) {
      pulse.repeat();
    } else {
      pulse.reset();
    }
  }

  @override
  void dispose() {
    pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Semantics(
      button: true,
      label: widget.playing ? '停止播放' : '播放语音',
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        AnimatedBuilder(
            animation: pulse,
            builder: (_, __) => Icon(
                !widget.playing || pulse.value >= 2 / 3
                    ? Icons.volume_up_rounded
                    : pulse.value >= 1 / 3
                        ? Icons.volume_down_rounded
                        : Icons.volume_mute_rounded,
                color: soraPink)),
        const SizedBox(width: 8),
        Text(widget.seconds == null ? '语音' : '${widget.seconds} 秒',
            style: const TextStyle(fontWeight: FontWeight.w600)),
      ]));
}
