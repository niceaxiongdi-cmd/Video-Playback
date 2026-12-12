import 'package:flutter/material.dart';
import '../../core/app_theme.dart';
import 'cinema_room.dart';

Widget _avatar(CinemaRoom room, Packet person) {
  final url = person['avatarUrl'];
  final name = person['displayName'] as String;
  return CircleAvatar(
      radius: 17,
      backgroundColor: soraBlush,
      foregroundColor: soraPink,
      foregroundImage:
          url == null ? null : NetworkImage(room.service.assetUrl(url)),
      child: Text(name.characters.take(1).toString()));
}

class CinemaChat extends StatelessWidget {
  const CinemaChat({super.key, required this.room});
  final CinemaRoom room;

  Widget line(Packet message) {
    final mine = message['userId'] == room.self;
    final name = message['name'] as String;
    if (message['kind'] != 'chat') {
      return Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Center(
              child: Text(
                  '$name ${message['kind'] == 'join' ? '加入了影院' : '已退出影院'}',
                  style: const TextStyle(fontSize: 12, color: soraMuted))));
    }
    final member =
        room.people.where((m) => m['userId'] == message['userId']).firstOrNull;
    return Padding(
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Row(
            textDirection: mine ? TextDirection.rtl : TextDirection.ltr,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _avatar(room, member ?? {'displayName': name}),
              const SizedBox(width: 8),
              Flexible(
                  child: Column(
                      crossAxisAlignment: mine
                          ? CrossAxisAlignment.end
                          : CrossAxisAlignment.start,
                      children: [
                    if (!mine)
                      Text(name,
                          style:
                              const TextStyle(fontSize: 12, color: soraMuted)),
                    Container(
                        margin: const EdgeInsets.only(top: 3),
                        padding: const EdgeInsets.symmetric(
                            horizontal: 13, vertical: 9),
                        decoration: BoxDecoration(
                            color: mine ? soraBlush : Colors.white,
                            border: Border.all(color: soraLine),
                            borderRadius: BorderRadius.circular(14)),
                        child: Text(message['text']))
                  ])),
              const SizedBox(width: 30)
            ]));
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
      listenable: room,
      builder: (context, _) => Column(children: [
            if (!room.connected)
              Padding(
                  padding: const EdgeInsets.all(6),
                  child: Text(room.state,
                      style: const TextStyle(color: soraMuted))),
            Expanded(
                child: room.chat.isEmpty
                    ? const Center(
                        child:
                            Text('还没有聊天消息', style: TextStyle(color: soraMuted)))
                    : ListView.builder(
                        reverse: true,
                        padding: const EdgeInsets.symmetric(
                            horizontal: 14, vertical: 8),
                        keyboardDismissBehavior:
                            ScrollViewKeyboardDismissBehavior.onDrag,
                        itemCount: room.chat.length,
                        itemBuilder: (_, i) =>
                            line(room.chat[room.chat.length - 1 - i]))),
            DecoratedBox(
                decoration: const BoxDecoration(
                    color: Colors.white,
                    border: Border(top: BorderSide(color: soraLine))),
                child: Padding(
                    padding: const EdgeInsets.fromLTRB(2, 8, 8, 8),
                    child: Row(children: [
                      IconButton(
                          tooltip: room.voice ? '文字聊天' : '语音聊天',
                          onPressed: !room.connected
                              ? null
                              : () {
                                  FocusScope.of(context).unfocus();
                                  if (room.voice) {
                                    room.leaveVoice();
                                  } else {
                                    room.joinVoice();
                                  }
                                },
                          icon: Icon(room.voice
                              ? Icons.keyboard_alt_outlined
                              : Icons.mic_none_rounded)),
                      if (room.voice) ...[
                        Expanded(
                            child: FilledButton.tonalIcon(
                                onPressed:
                                    room.changing ? null : room.toggleMic,
                                icon:
                                    Icon(room.mic ? Icons.mic : Icons.mic_off),
                                label: Text(
                                    room.mic ? '麦克风已开 · 静音' : '正在收听 · 开麦'))),
                        IconButton(
                            tooltip: '播放语音',
                            onPressed: () => room.bridge({'type': 'resume'}),
                            icon: const Icon(Icons.volume_up_rounded))
                      ] else ...[
                        Expanded(
                            child: TextField(
                                controller: room.draft,
                                maxLength: 280,
                                textInputAction: TextInputAction.send,
                                onSubmitted: (_) => room.post(),
                                decoration: const InputDecoration(
                                    isDense: true,
                                    hintText: '发消息和大家聊聊',
                                    counterText: ''))),
                        const SizedBox(width: 6),
                        IconButton.filled(
                            tooltip: '发送',
                            onPressed: room.connected ? room.post : null,
                            icon: const Icon(Icons.send_rounded))
                      ]
                    ])))
          ]));
}

class CinemaActions extends StatelessWidget {
  const CinemaActions({super.key, required this.room});
  final CinemaRoom room;
  void members(BuildContext context) {
    showModalBottomSheet<void>(
        context: context,
        showDragHandle: true,
        builder: (ctx) => SafeArea(
            child: ListenableBuilder(
                listenable: room,
                builder: (_, __) => ListView(
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                        children: [
                          Center(
                              child: Text('当前用户（${room.people.length}）',
                                  style: const TextStyle(
                                      fontWeight: FontWeight.bold,
                                      fontSize: 18))),
                          for (final m in room.people)
                            ListTile(
                                leading: _avatar(room, m),
                                title: Text(m['displayName'],
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis),
                                subtitle: Text([
                                  if (m['userId'] == room.owner) '房主',
                                  if (m['userId'] == room.self) '我',
                                  m['voice'] == true
                                      ? (m['microphone'] == true ? '开麦' : '收听中')
                                      : '文字'
                                ].join(' · ')),
                                trailing: room.voice && m['voice'] == true
                                    ? SizedBox(
                                        width: 145,
                                        child: Row(children: [
                                          Icon(
                                              m['userId'] == room.self
                                                  ? Icons.mic
                                                  : Icons.volume_up,
                                              size: 18),
                                          Expanded(
                                              child: Slider(
                                                  value: room.volumes[
                                                          m['userId']] ??
                                                      100,
                                                  max: 100,
                                                  onChanged: (v) => room.volume(
                                                      m['userId'], v)))
                                        ]))
                                    : Icon(
                                        m['microphone'] == true
                                            ? Icons.mic
                                            : Icons.mic_off_outlined,
                                        color: soraMuted))
                        ]))));
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
      listenable: room,
      builder: (_, __) => Row(mainAxisSize: MainAxisSize.min, children: [
            TextButton.icon(
                onPressed: room.connected
                    ? () => showModalBottomSheet<void>(
                        context: context,
                        showDragHandle: true,
                        builder: (_) => _Invite(room: room))
                    : null,
                icon: const Icon(Icons.person_add_alt_1, size: 18),
                label: const Text('邀请好友')),
            TextButton.icon(
                onPressed: () => members(context),
                icon: const Icon(Icons.group_outlined, size: 20),
                label: Text('${room.people.length} 人'))
          ]));
}

class _Invite extends StatefulWidget {
  const _Invite({required this.room});
  final CinemaRoom room;
  @override
  State<_Invite> createState() => _InviteState();
}

class _InviteState extends State<_Invite> {
  late var friends = widget.room.service.cinemaFriends(widget.room.id);
  final pending = <String>{};
  final sent = <String>{};
  String error = '';
  Future<void> invite(String uid) async {
    setState(() {
      pending.add(uid);
      error = '';
    });
    try {
      final delay = await widget.room.service.inviteFriend(widget.room.id, uid);
      if (!mounted) return;
      setState(() => sent.add(uid));
      Future.delayed(Duration(milliseconds: delay > 0 ? delay : 15000), () {
        if (mounted) setState(() => sent.remove(uid));
      });
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => pending.remove(uid));
    }
  }

  @override
  Widget build(BuildContext context) => SafeArea(
          child: Column(children: [
        const Text('邀请好友',
            style: TextStyle(fontWeight: FontWeight.bold, fontSize: 18)),
        if (error.isNotEmpty) Text(error),
        Expanded(
            child: FutureBuilder(
                future: friends,
                builder: (context, s) {
                  if (s.hasError) {
                    return Center(
                        child: TextButton(
                            onPressed: () => setState(() => friends = widget
                                .room.service
                                .cinemaFriends(widget.room.id)),
                            child: const Text('重新加载好友')));
                  }
                  if (!s.hasData) {
                    return const Center(child: CircularProgressIndicator());
                  }
                  if (s.data!.isEmpty) {
                    return const Center(child: Text('暂无互相关注的好友'));
                  }
                  return ListenableBuilder(
                      listenable: widget.room,
                      builder: (_, __) => ListView(children: [
                            for (final f in s.data!)
                              ListTile(
                                  leading: _avatar(widget.room, f),
                                  title: Text(f['displayName']),
                                  subtitle: Text('UID ${f['uid']}'),
                                  trailing: FilledButton.tonal(
                                      onPressed: pending.contains(f['uid']) ||
                                              sent.contains(f['uid']) ||
                                              !widget.room.connected
                                          ? null
                                          : () => invite(f['uid']),
                                      child: Text(sent.contains(f['uid'])
                                          ? '已邀请'
                                          : '邀请')))
                          ]));
                }))
      ]));
}

class CinemaDanmaku extends StatelessWidget {
  const CinemaDanmaku({super.key, required this.room});
  final CinemaRoom room;
  @override
  Widget build(BuildContext context) => IgnorePointer(
      child: ListenableBuilder(
          listenable: room,
          builder: (_, __) => LayoutBuilder(
              builder: (_, box) => Stack(children: [
                    for (final line in room.overlays)
                      TweenAnimationBuilder<double>(
                          key: ValueKey(line['id']),
                          tween: Tween(begin: 0.0, end: 1.0),
                          duration: const Duration(seconds: 8),
                          onEnd: () => room.overlays.remove(line),
                          builder: (_, t, child) => Positioned(
                              top: 14.0 + (line['lane'] as int) * 32,
                              left: box.maxWidth * (1 - t),
                              child: FractionalTranslation(
                                  translation: Offset(-t, 0), child: child)),
                          child: Text('${line['name']}：${line['text']}',
                              maxLines: 1,
                              style: const TextStyle(
                                  fontSize: 19,
                                  fontWeight: FontWeight.bold,
                                  color: Colors.white,
                                  shadows: [
                                    Shadow(blurRadius: 4, color: Colors.black),
                                    Shadow(
                                        offset: Offset(1, 1),
                                        color: Colors.black)
                                  ])))
                  ]))));
}
