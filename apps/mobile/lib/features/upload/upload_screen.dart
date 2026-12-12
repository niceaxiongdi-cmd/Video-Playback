import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../common/page_status.dart';
import '../../core/api_client.dart';
import '../../core/app_theme.dart';
import '../../providers/session_controller.dart';
import '../../services/soraplay_service.dart';

class UploadScreen extends StatelessWidget {
  const UploadScreen({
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
                icon: Icons.cloud_upload_outlined,
                title: '登录后投稿',
                detail: '投稿审核进度可在个人中心的「我的投稿」查看。',
                action: FilledButton(
                  onPressed: openProfile,
                  child: const Text('去登录'),
                ),
              )
            : _UploadForm(key: ValueKey(account.uid), service: service),
      );
}

class _UploadForm extends StatefulWidget {
  const _UploadForm({super.key, required this.service});

  final SoraPlayService service;

  @override
  State<_UploadForm> createState() => _UploadFormState();
}

class _SelectedFile {
  const _SelectedFile(this.file, this.name);

  final File file;
  final String name;

  Future<void> release() async {
    try {
      await file.delete();
    } on FileSystemException {
      // The platform cache can already have evicted the file.
    }
  }
}

class _UploadFormState extends State<_UploadForm> {
  static const picker = MethodChannel('soraplay/video-picker');
  final form = GlobalKey<FormState>();
  final title = TextEditingController();
  final description = TextEditingController();
  late Future<List<({String slug, String label})>> categories =
      widget.service.categories();
  _SelectedFile? file;
  _SelectedFile? cover;
  String? category;
  String? draftId;
  String? error;
  bool busy = false;
  bool picking = false;
  bool coverChanged = false;
  bool sourceAttempted = false;
  String? stage;
  double? progress;

  @override
  void dispose() {
    if (!busy) {
      file?.release();
      cover?.release();
    }
    title.dispose();
    description.dispose();
    super.dispose();
  }

  Future<void> _pickFile({bool isCover = false}) async {
    setState(() {
      picking = true;
      error = null;
    });
    try {
      final result = await picker
          .invokeMapMethod<String, String>(isCover ? 'pickCover' : 'pick');
      if (result == null) return;
      final picked = _SelectedFile(File(result['path']!), result['name']!);
      if (!mounted) {
        await picked.release();
        return;
      }
      (isCover ? cover : file)?.release();
      setState(() {
        if (isCover) {
          cover = picked;
          coverChanged = true;
        } else {
          file = picked;
        }
      });
    } on PlatformException catch (failure) {
      if (mounted) {
        setState(() => error = failure.message ?? '暂时无法读取所选文件。');
      }
    } catch (_) {
      if (mounted) setState(() => error = '暂时无法读取所选文件，请重新选择。');
    } finally {
      if (mounted) setState(() => picking = false);
    }
  }

  void _clearCover() {
    cover?.release();
    setState(() {
      cover = null;
      coverChanged = true;
    });
  }

  Future<void> _submit() async {
    if (busy || picking || !form.currentState!.validate()) return;
    final selected = file;
    final selectedCover = cover;
    if (selected == null) {
      setState(() => error = '请先选择视频文件。');
      return;
    }
    final selectedCategory = category;
    if (selectedCategory == null) {
      setState(() => error = '请选择视频分区。');
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      busy = true;
      error = null;
      stage = '保存投稿信息';
    });
    try {
      final previousId = draftId;
      final submitted = sourceAttempted &&
          previousId != null &&
          const {'READY', 'PUBLISHED'}
              .contains((await widget.service.myVideo(previousId)).status);
      if (!mounted) return;
      if (!submitted) {
        final id = await widget.service.saveVideoDraft(
          id: previousId,
          title: title.text.trim(),
          description: description.text.trim(),
          category: selectedCategory,
        );
        if (!mounted) return;
        draftId = id;
        if (coverChanged) {
          setState(() => stage = '保存封面');
          if (selectedCover == null) {
            await widget.service.removeVideoPoster(id);
          } else {
            final contentType = switch (selectedCover.name.toLowerCase()) {
              final name when name.endsWith('.png') => 'image/png',
              final name when name.endsWith('.webp') => 'image/webp',
              _ => 'image/jpeg',
            };
            await widget.service.uploadVideoPoster(
              id,
              bytes: selectedCover.file.openRead(),
              length: await selectedCover.file.length(),
              filename: selectedCover.name,
              contentType: contentType,
            );
          }
          if (!mounted) return;
          coverChanged = false;
        }
        setState(() {
          progress = 0;
          stage = '上传视频';
        });
        sourceAttempted = true;
        await widget.service.uploadVideoSource(
          id,
          bytes: selected.file.openRead(),
          length: await selected.file.length(),
          filename: selected.name,
          contentType: selected.name.toLowerCase().endsWith('.webm')
              ? 'video/webm'
              : 'video/mp4',
          onProgress: (sent, total) {
            if (mounted && total > 0) setState(() => progress = sent / total);
          },
        );
      }
      if (!mounted) return;
      await selected.release();
      await selectedCover?.release();
      if (!mounted) return;
      form.currentState!.reset();
      title.clear();
      description.clear();
      setState(() {
        file = null;
        cover = null;
        category = null;
        draftId = null;
        coverChanged = false;
        sourceAttempted = false;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('已提交审核，可在「我的投稿」查看进度。')),
      );
    } on ApiException catch (failure) {
      if (mounted) setState(() => error = failure.message);
    } catch (_) {
      if (mounted) setState(() => error = '投稿暂未完成，请检查视频文件后重试。');
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
          progress = null;
          stage = null;
        });
      } else {
        await selected.release();
        await selectedCover?.release();
      }
    }
  }

  @override
  Widget build(BuildContext context) => Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 640),
          child: Form(
            key: form,
            child: ListView(
              padding: const EdgeInsets.fromLTRB(18, 12, 18, 28),
              children: [
                Material(
                  color: soraBlush,
                  borderRadius: BorderRadius.circular(22),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(22),
                    onTap: busy || picking ? null : () => _pickFile(),
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(
                        children: [
                          const Icon(Icons.video_call_outlined,
                              size: 36, color: soraPink),
                          const SizedBox(height: 8),
                          Text(
                            file?.name ?? '选择视频',
                            textAlign: TextAlign.center,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                fontSize: 17, fontWeight: FontWeight.w800),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            picking
                                ? '正在选择文件'
                                : file == null
                                    ? 'MP4 或 WebM，最大 100 MiB'
                                    : '点击更换视频',
                            style: const TextStyle(color: soraMuted),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: cover == null
                      ? const Icon(Icons.image_outlined, color: soraPink)
                      : ClipRRect(
                          borderRadius: BorderRadius.circular(6),
                          child: Image.file(
                            cover!.file,
                            width: 64,
                            height: 42,
                            cacheWidth: 256,
                            fit: BoxFit.cover,
                            errorBuilder: (_, __, ___) =>
                                const Icon(Icons.broken_image_outlined),
                          ),
                        ),
                  title: Text(cover?.name ?? '选择封面（选填）',
                      maxLines: 1, overflow: TextOverflow.ellipsis),
                  subtitle: Text(cover == null ? '未选择时使用视频第一个有画面的帧' : '点击更换封面'),
                  onTap:
                      busy || picking ? null : () => _pickFile(isCover: true),
                  trailing: cover == null
                      ? null
                      : IconButton(
                          tooltip: '移除封面',
                          onPressed: busy || picking ? null : _clearCover,
                          icon: const Icon(Icons.close),
                        ),
                ),
                const SizedBox(height: 20),
                TextFormField(
                  controller: title,
                  enabled: !busy,
                  maxLength: 160,
                  textInputAction: TextInputAction.next,
                  decoration: const InputDecoration(labelText: '视频标题'),
                  validator: (value) =>
                      value == null || value.trim().isEmpty ? '请输入标题' : null,
                ),
                const SizedBox(height: 10),
                FutureBuilder<List<({String slug, String label})>>(
                  future: categories,
                  builder: (context, snapshot) {
                    if (snapshot.hasError) {
                      return ListTile(
                        title: const Text('分区加载失败'),
                        trailing: TextButton(
                          onPressed: () => setState(
                              () => categories = widget.service.categories()),
                          child: const Text('重试'),
                        ),
                      );
                    }
                    return DropdownButtonFormField<String>(
                      value: category,
                      isExpanded: true,
                      decoration: InputDecoration(
                        labelText: snapshot.hasData ? '视频分区' : '正在加载分区',
                      ),
                      items: [
                        for (final entry in snapshot.data ?? [])
                          DropdownMenuItem(
                              value: entry.label, child: Text(entry.label)),
                      ],
                      onChanged: busy || !snapshot.hasData
                          ? null
                          : (value) => setState(() => category = value),
                      validator: (value) => value == null ? '请选择视频分区' : null,
                    );
                  },
                ),
                const SizedBox(height: 16),
                TextFormField(
                  controller: description,
                  enabled: !busy,
                  maxLength: 2000,
                  minLines: 3,
                  maxLines: 5,
                  decoration: const InputDecoration(labelText: '视频简介（选填）'),
                ),
                if (stage != null) ...[
                  Text(stage!),
                  const SizedBox(height: 8),
                  LinearProgressIndicator(value: progress),
                  const SizedBox(height: 12),
                ],
                if (error != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: Text(error!,
                        style: TextStyle(
                            color: Theme.of(context).colorScheme.error)),
                  ),
                FilledButton.icon(
                  onPressed: busy || picking ? null : _submit,
                  icon: const Icon(Icons.publish_rounded),
                  label: const Text('提交审核'),
                ),
              ],
            ),
          ),
        ),
      );
}
