import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';

import '../../core/app_theme.dart';
import '../../models/inbox.dart';
import '../../services/soraplay_service.dart';

class CommentMentions extends StatefulWidget {
  const CommentMentions(
      {super.key,
      required this.service,
      required this.controller,
      required this.focus,
      required this.child,
      required this.onNotice});
  final SoraPlayService service;
  final TextEditingController controller;
  final FocusNode focus;
  final Widget child;
  final ValueChanged<String> onNotice;

  @override
  State<CommentMentions> createState() => _CommentMentionsState();
}

class _CommentMentionsState extends State<CommentMentions> {
  final link = LayerLink();
  final portal = OverlayPortalController();
  final token = RegExp(r'[@＠][^\s@＠]{0,80}$');

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_sync);
    widget.focus.addListener(_sync);
  }

  @override
  void dispose() {
    widget.controller.removeListener(_sync);
    widget.focus.removeListener(_sync);
    super.dispose();
  }

  RegExpMatch? get current {
    final value = widget.controller.value;
    if (!value.selection.isValid || !value.selection.isCollapsed) return null;
    return token.firstMatch(value.text.substring(0, value.selection.start));
  }

  void _sync() {
    if (widget.focus.hasFocus && current != null) {
      if (!portal.isShowing) portal.show();
    } else if (portal.isShowing) {
      portal.hide();
    }
  }

  void _choose(String name) {
    final match = current;
    if (match == null) return;
    final insert = '@$name ';
    final text =
        widget.controller.text.replaceRange(match.start, match.end, insert);
    if (text.length > 300) {
      widget.onNotice('加入提及后将超过 300 字，请先缩短评论。');
      return;
    }
    widget.controller.value = TextEditingValue(
        text: text,
        selection:
            TextSelection.collapsed(offset: match.start + insert.length));
    widget.focus.requestFocus();
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
      builder: (context, bounds) => OverlayPortal(
            controller: portal,
            overlayChildBuilder: (context) => Align(
              alignment: Alignment.topLeft,
              child: CompositedTransformFollower(
                link: link,
                showWhenUnlinked: false,
                targetAnchor: Alignment.topCenter,
                followerAnchor: Alignment.bottomCenter,
                offset: const Offset(0, -4),
                child: TextFieldTapRegion(
                  onTapOutside: (_) => portal.hide(),
                  child: ValueListenableBuilder<TextEditingValue>(
                    valueListenable: widget.controller,
                    builder: (context, _, __) {
                      final query = current?.group(0)?.substring(1) ?? '';
                      final media = MediaQuery.of(context);
                      final height = (media.size.height -
                              media.viewInsets.bottom -
                              media.padding.top -
                              120)
                          .clamp(145.0, 260.0);
                      return Material(
                        elevation: 8,
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(15),
                        clipBehavior: Clip.antiAlias,
                        child: SizedBox(
                          width: math.min(bounds.maxWidth - 16, 510),
                          height: height,
                          child: Column(children: [
                            Padding(
                                padding: const EdgeInsets.only(left: 12),
                                child: Row(children: [
                                  const Icon(Icons.search,
                                      size: 17, color: soraMuted),
                                  const SizedBox(width: 6),
                                  Expanded(
                                      child: Text(
                                          query.isEmpty
                                              ? '继续输入昵称或 UID 搜索已关注用户'
                                              : '搜索关注 · $query',
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                              fontSize: 12, color: soraMuted))),
                                  IconButton(
                                      tooltip: '关闭提及列表',
                                      onPressed: portal.hide,
                                      constraints:
                                          const BoxConstraints.tightFor(
                                              width: 36, height: 36),
                                      icon: const Icon(Icons.close, size: 17)),
                                ])),
                            Expanded(
                                child: Row(children: [
                              Expanded(
                                  child: _People(
                                      service: widget.service,
                                      query: '',
                                      choose: _choose)),
                              if (query.isNotEmpty) ...[
                                const VerticalDivider(
                                    width: 1, color: soraLine),
                                Expanded(
                                    child: _People(
                                        key: ValueKey(query),
                                        service: widget.service,
                                        query: query,
                                        choose: _choose)),
                              ],
                            ])),
                          ]),
                        ),
                      );
                    },
                  ),
                ),
              ),
            ),
            child: CompositedTransformTarget(link: link, child: widget.child),
          ));
}

class _People extends StatefulWidget {
  const _People(
      {super.key,
      required this.service,
      required this.query,
      required this.choose});
  final SoraPlayService service;
  final String query;
  final ValueChanged<String> choose;

  @override
  State<_People> createState() => _PeopleState();
}

class _PeopleState extends State<_People> {
  final people = <ChatPeer>[];
  final scroll = ScrollController();
  Timer? debounce;
  int page = 1;
  bool loading = false, failed = false, more = true;

  @override
  void initState() {
    super.initState();
    debounce = Timer(
        widget.query.isEmpty
            ? Duration.zero
            : const Duration(milliseconds: 220),
        _load);
    scroll.addListener(() {
      if (!failed && scroll.position.extentAfter < 55) _load();
    });
  }

  @override
  void dispose() {
    debounce?.cancel();
    scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (loading || !more) return;
    setState(() {
      loading = true;
      failed = false;
    });
    try {
      final result = await widget.service.mentionUsers(widget.query, page);
      if (!mounted) return;
      people.addAll(result.items);
      more = result.hasMore;
      page++;
    } catch (_) {
      failed = true;
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Widget _row(ChatPeer? user) {
    final name = user?.name ?? 'yoho助手';
    final image = user?.avatar;
    return InkWell(
      onTap: () => widget.choose(
          user != null && name.toLowerCase().contains('yoho助手')
              ? user.uid
              : name),
      child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
          child: Row(children: [
            CircleAvatar(
                radius: 15,
                backgroundColor: soraBlush,
                foregroundColor: soraPink,
                foregroundImage: image == null
                    ? null
                    : NetworkImage(widget.service.assetUrl(image)),
                child: user == null
                    ? const Icon(Icons.smart_toy_outlined, size: 17)
                    : Text(name.characters.firstOrNull ?? 'S',
                        style: const TextStyle(fontSize: 13))),
            const SizedBox(width: 7),
            Expanded(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                  Text(name,
                      overflow: TextOverflow.ellipsis,
                      maxLines: 1,
                      style: const TextStyle(fontSize: 13, color: soraInk)),
                  Text(user == null ? 'AI 智能助手' : 'UID ${user.uid}',
                      overflow: TextOverflow.ellipsis,
                      maxLines: 1,
                      style: const TextStyle(fontSize: 10, color: soraMuted)),
                ])),
          ])),
    );
  }

  @override
  Widget build(BuildContext context) =>
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
            child: Text(widget.query.isEmpty ? '好友' : '已关注',
                style: const TextStyle(fontSize: 12, color: soraPink))),
        if (widget.query.isEmpty) _row(null),
        Expanded(
            child: ListView.builder(
          controller: scroll,
          padding: EdgeInsets.zero,
          itemCount: people.length + (more || people.isEmpty ? 1 : 0),
          itemBuilder: (_, i) {
            if (i < people.length) return _row(people[i]);
            if (failed) {
              return TextButton(onPressed: _load, child: const Text('加载失败，重试'));
            }
            if (!more) {
              return Padding(
                  padding: const EdgeInsets.all(9),
                  child: Text(widget.query.isEmpty ? '暂无互关好友' : '没有匹配的关注用户',
                      style: const TextStyle(fontSize: 12, color: soraMuted)));
            }
            if (loading || page == 1) {
              return const Center(
                  child: Text('加载中…', style: TextStyle(fontSize: 12)));
            }
            return TextButton(onPressed: _load, child: const Text('加载更多'));
          },
        )),
      ]);
}
