import 'package:flutter/material.dart';

import '../../core/api_client.dart';
import '../../core/app_theme.dart';
import '../../models/favorite_folder.dart';
import '../../services/soraplay_service.dart';

/// 与网页端一致的收藏弹框：勾选收藏夹、创建新的收藏夹。
/// 返回 `true` 表示该视频收藏在至少一个收藏夹里。
Future<bool?> showFavoriteFolderSheet(
  BuildContext context, {
  required SoraPlayService service,
  required String videoId,
}) =>
    showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _FavoriteFolderSheet(service: service, videoId: videoId),
    );

class _FavoriteFolderSheet extends StatefulWidget {
  const _FavoriteFolderSheet({required this.service, required this.videoId});

  final SoraPlayService service;
  final String videoId;

  @override
  State<_FavoriteFolderSheet> createState() => _FavoriteFolderSheetState();
}

class _FavoriteFolderSheetState extends State<_FavoriteFolderSheet> {
  final name = TextEditingController();
  List<FavoriteFolder>? folders;
  String? error;
  String? feedback;
  bool busy = false;
  bool creating = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    name.dispose();
    super.dispose();
  }

  bool get saved =>
      folders?.any((folder) => folder.videoIds.contains(widget.videoId)) ??
      false;

  String _message(Object error) => error is ApiException && error.statusCode == 401
      ? '请先登录后再收藏。'
      : error.toString();

  Future<void> _load() async {
    setState(() {
      error = null;
      folders = null;
    });
    try {
      final items = await widget.service.favoriteFolders();
      if (!mounted) return;
      setState(() => folders = items);
    } catch (cause) {
      if (!mounted) return;
      setState(() => error = _message(cause));
    }
  }

  Future<void> _run(Future<void> Function() task) async {
    if (busy) return;
    setState(() {
      busy = true;
      feedback = null;
    });
    try {
      await task();
    } catch (cause) {
      if (mounted) setState(() => feedback = _message(cause));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _toggle(FavoriteFolder folder) async {
    final on = !folder.videoIds.contains(widget.videoId);
    setState(() {
      folders = [
        for (final item in folders ?? const <FavoriteFolder>[])
          item.id == folder.id
              ? item.copyWith(videoIds: on
                  ? [widget.videoId, ...item.videoIds]
                  : item.videoIds.where((id) => id != widget.videoId).toList())
              : item,
      ];
    });
    await _run(() async {
      await widget.service
          .setFavoriteFolderVideo(folder.id, widget.videoId, on);
    });
    if (!mounted) return;
    if (error != null || feedback != null) _load();
  }

  Future<void> _create() async {
    final value = name.text.trim();
    if (value.isEmpty) return;
    await _run(() async {
      final folder = await widget.service.createFavoriteFolder(value);
      if (!mounted) return;
      name.clear();
      setState(() {
        creating = false;
        folders = [...?folders, folder];
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    return Padding(
      padding: EdgeInsets.only(bottom: media.viewInsets.bottom),
      child: Container(
        constraints: BoxConstraints(maxHeight: media.size.height * 0.76),
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
        child: SafeArea(
          top: false,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const SizedBox(height: 10),
              Container(
                width: 42,
                height: 4,
                decoration: BoxDecoration(
                  color: soraLine,
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 14, 12, 0),
                child: Row(
                  children: [
                    const Expanded(
                      child: Text('收藏到',
                          style: TextStyle(
                              fontSize: 17, fontWeight: FontWeight.w800)),
                    ),
                    IconButton(
                      tooltip: '关闭',
                      onPressed: () => Navigator.of(context).pop(saved),
                      icon: const Icon(Icons.close_rounded, color: soraMuted),
                    ),
                  ],
                ),
              ),
              const Padding(
                padding: EdgeInsets.fromLTRB(20, 0, 20, 10),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Text('勾选要保存到的收藏夹。',
                      style: TextStyle(fontSize: 12.5, color: soraMuted)),
                ),
              ),
              Flexible(child: _body()),
              if (feedback != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
                  child: Text(feedback!,
                      style: const TextStyle(fontSize: 12.5, color: soraPink)),
                ),
              const Divider(height: 20, color: soraLine),
              _footer(),
            ],
          ),
        ),
      ),
    );
  }

  Widget _body() {
    if (error != null) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 8),
        child: Row(
          children: [
            Expanded(
              child: Text(error!,
                  style: const TextStyle(fontSize: 13, color: soraMuted)),
            ),
            TextButton(onPressed: _load, child: const Text('重试')),
          ],
        ),
      );
    }
    final items = folders;
    if (items == null) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 28),
        child: Center(child: CircularProgressIndicator(strokeWidth: 2.4)),
      );
    }
    return ListView.separated(
      shrinkWrap: true,
      padding: const EdgeInsets.fromLTRB(12, 0, 12, 4),
      itemCount: items.length,
      separatorBuilder: (_, __) => const SizedBox(height: 2),
      itemBuilder: (context, index) {
        final folder = items[index];
        final checked = folder.videoIds.contains(widget.videoId);
        return InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: busy ? null : () => _toggle(folder),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
            child: Row(
              children: [
                Container(
                  width: 34,
                  height: 34,
                  decoration: const BoxDecoration(
                      color: soraBlush, shape: BoxShape.circle),
                  child: const Icon(Icons.folder_rounded,
                      size: 18, color: soraPink),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    folder.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                        fontSize: 14.5, fontWeight: FontWeight.w600),
                  ),
                ),
                Text('${folder.videoIds.length}',
                    style:
                        const TextStyle(fontSize: 12, color: soraMuted)),
                const SizedBox(width: 8),
                Checkbox(
                  value: checked,
                  visualDensity: VisualDensity.compact,
                  materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  activeColor: soraPink,
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(5)),
                  onChanged: busy ? null : (_) => _toggle(folder),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _footer() {
    if (!creating) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
        child: Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: folders == null || busy
                ? null
                : () => setState(() => creating = true),
            style: TextButton.styleFrom(foregroundColor: soraPink),
            icon: const Icon(Icons.add_rounded, size: 19),
            label: const Text('新建收藏夹',
                style: TextStyle(fontWeight: FontWeight.w700)),
          ),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
      child: Row(
        children: [
          Expanded(
            child: TextField(
              controller: name,
              autofocus: true,
              maxLength: 40,
              onSubmitted: (_) => _create(),
              decoration: const InputDecoration(
                hintText: '收藏夹名称',
                counterText: '',
                isDense: true,
                contentPadding:
                    EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              ),
            ),
          ),
          const SizedBox(width: 10),
          FilledButton(
            onPressed: busy ? null : _create,
            style: FilledButton.styleFrom(backgroundColor: soraPink),
            child: const Text('创建'),
          ),
        ],
      ),
    );
  }
}
