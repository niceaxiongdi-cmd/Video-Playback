import 'dart:async';
import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../models/assistant.dart';
import '../../services/soraplay_service.dart';

class VideoAssistantPanel extends StatefulWidget {
  const VideoAssistantPanel(
      {super.key,
      required this.service,
      required this.videoId,
      required this.creatorUid,
      required this.onSeek,
      required this.onCaptions});
  final SoraPlayService service;
  final String videoId;
  final String? creatorUid;
  final ValueChanged<int> onSeek;
  final void Function(List<TranscriptCue> cues, bool enabled) onCaptions;
  @override
  State<VideoAssistantPanel> createState() => _VideoAssistantPanelState();
}

class _VideoAssistantPanelState extends State<VideoAssistantPanel> {
  final states = <String, Map<String, dynamic>>{};
  final errors = <String, String>{};
  final busy = <String>{}, expanded = <String>{};
  final timers = <String, Timer>{};
  final question = TextEditingController(), time = TextEditingController();
  bool canTranscribe = false, captions = false, asking = false;
  Map<String, dynamic>? answer;
  @override
  void initState() {
    super.initState();
    unawaited(permissions());
  }

  Future<void> permissions() async {
    if (!widget.service.hasSession) return;
    try {
      final viewer = await widget.service.currentAccount();
      if (mounted) {
        setState(() => canTranscribe = viewer != null &&
            (viewer.uid == widget.creatorUid ||
                ['ADMIN', 'SUPER_ADMIN'].contains(viewer.role.toUpperCase())));
      }
    } catch (_) {/* The server checks permissions again when generating. */}
  }

  @override
  void dispose() {
    for (final timer in timers.values) {
      timer.cancel();
    }
    question.dispose();
    time.dispose();
    super.dispose();
  }

  Future<void> load(String kind, {bool start = false}) async {
    if (busy.contains(kind)) return;
    timers.remove(kind)?.cancel();
    setState(() {
      busy.add(kind);
      errors.remove(kind);
    });
    try {
      var value = await widget.service
          .mediaAnalysis(widget.videoId, kind, start: start);
      if (start && value['status'] == 'ready') {
        value = await widget.service.mediaAnalysis(widget.videoId, kind);
      }
      if (!mounted) return;
      setState(() => states[kind] = value);
      if (value['status'] == 'processing' && expanded.contains(kind)) {
        timers[kind] = Timer(const Duration(seconds: 3), () {
          if (mounted) load(kind);
        });
      }
    } catch (e) {
      if (mounted) {
        setState(
            () => errors[kind] = e is ApiException ? e.message : '加载失败，请重试。');
      }
    } finally {
      if (mounted) setState(() => busy.remove(kind));
    }
  }

  List<TranscriptCue> get cues => (states['transcript']?['cues'] as List? ?? [])
      .map((e) => TranscriptCue.fromJson(e as Map))
      .toList();
  Future<void> ask() async {
    final prompt = question.text.trim();
    if (asking || prompt.isEmpty) return;
    final at = time.text.trim().isEmpty ? null : mediaTime(time.text);
    if (time.text.trim().isNotEmpty && at == null) {
      setState(() => errors['ask'] = '时间格式为 mm:ss 或 hh:mm:ss。');
      return;
    }
    setState(() {
      asking = true;
      errors.remove('ask');
      answer = null;
    });
    try {
      final result =
          await widget.service.askVisual(widget.videoId, prompt, atMs: at);
      if (mounted) setState(() => answer = result);
    } catch (e) {
      if (mounted) {
        setState(() =>
            errors['ask'] = e is ApiException ? e.message : '画面问答失败，请重试。');
      }
    } finally {
      if (mounted) setState(() => asking = false);
    }
  }

  Widget jump(int ms, {String? label}) => TextButton(
      onPressed: () => widget.onSeek(ms), child: Text(label ?? mediaClock(ms)));

  Widget section(String kind, String title, bool generate,
      Widget Function(Map<String, dynamic>) body) {
    final data = states[kind], status = data?['status'];
    return ExpansionTile(
        title: Text(title),
        tilePadding: EdgeInsets.zero,
        onExpansionChanged: (open) {
          if (open) {
            expanded.add(kind);
            load(kind);
          } else {
            expanded.remove(kind);
            timers.remove(kind)?.cancel();
          }
        },
        children: [
          if (busy.contains(kind)) const LinearProgressIndicator(),
          if (errors[kind] != null)
            Padding(
                padding: const EdgeInsets.all(8), child: Text(errors[kind]!)),
          if (status == 'processing')
            Padding(
                padding: const EdgeInsets.all(8),
                child: Text(
                    '处理中…${data?['total'] is num ? ' ${data?['completed'] ?? 0}/${data?['total']}' : ''}')),
          if (status == 'failed')
            Text(data?['message'] as String? ?? '处理失败，请重试。'),
          if (status == 'ready') body(data!),
          if (status != 'ready' && status != 'processing')
            Padding(
                padding: const EdgeInsets.all(8),
                child: Text(kind == 'summary'
                    ? '先生成字幕，再整理全文摘要、章节与知识点。'
                    : kind == 'visual'
                        ? '解析关键帧和画面文字；也可填写具体时间后直接提问。'
                        : '字幕由投稿人或管理员生成，生成后所有观众可查看。')),
          Wrap(spacing: 8, children: [
            if (generate &&
                widget.service.hasSession &&
                status != 'ready' &&
                status != 'processing')
              TextButton(
                  onPressed: busy.contains(kind)
                      ? null
                      : () => load(kind, start: true),
                  child: const Text('开始生成')),
            TextButton(
                onPressed: busy.contains(kind) ? null : () => load(kind),
                child: const Text('刷新')),
          ]),
        ]);
  }

  Widget points(List list) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: list.map<Widget>((raw) {
        final p = raw as Map;
        return Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('• ${p['text']}'),
              Wrap(
                  children: (p['references'] as List? ?? [])
                      .map<Widget>((r) => jump((r['startMs'] as num).toInt(),
                          label:
                              '${mediaClock((r['startMs'] as num).toInt())}–${mediaClock((r['endMs'] as num).toInt())}'))
                      .toList())
            ]));
      }).toList());

  @override
  Widget build(BuildContext context) =>
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Padding(
            padding: EdgeInsets.only(top: 16), child: Text('yoho助手 · 视频分析')),
        section(
            'transcript',
            '字幕与时间轴',
            canTranscribe,
            (_) => Column(children: [
                  SwitchListTile(
                      title: const Text('在播放器中显示字幕'),
                      value: captions,
                      onChanged: (value) {
                        setState(() => captions = value);
                        widget.onCaptions(cues, value);
                      }),
                  SizedBox(
                      height: 220,
                      child: ListView.builder(
                          itemCount: cues.length,
                          itemBuilder: (_, i) => ListTile(
                              dense: true,
                              leading: Text(mediaClock(cues[i].startMs)),
                              title: Text(cues[i].text),
                              onTap: () => widget.onSeek(cues[i].startMs)))),
                ])),
        section('summary', '摘要、章节与知识点', true, (state) {
          final summary = state['summary'] as Map;
          return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SelectableText(summary['overview'] as String),
                const Text('依据语音字幕整理，未覆盖的画面内容需使用画面问答。',
                    style: TextStyle(fontSize: 12)),
                points(summary['knowledgePoints'] as List? ?? []),
                for (final chapter in summary['chapters'] as List? ?? [])
                  ExpansionTile(
                      title: Text(chapter['title'] as String),
                      leading: jump((chapter['startMs'] as num).toInt()),
                      children: [
                        SelectableText(chapter['summary'] as String),
                        points(chapter['keyPoints'] as List? ?? [])
                      ]),
              ]);
        }),
        section('visual', '关键帧与画面文字', true, (state) {
          final frames = (state['analysis'] as Map)['frames'] as List;
          return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('关键帧为抽样画面，不表示视频的全部连续内容。',
                    style: TextStyle(fontSize: 12)),
                SizedBox(
                    height: 330,
                    child: ListView.builder(
                        scrollDirection: Axis.horizontal,
                        itemCount: frames.length,
                        itemBuilder: (_, i) {
                          final f = frames[i] as Map;
                          final ms = (f['timeMs'] as num).toInt();
                          return SizedBox(
                              width: 255,
                              child: Card(
                                  child: SingleChildScrollView(
                                      child: Padding(
                                          padding: const EdgeInsets.all(8),
                                          child: Column(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.start,
                                              children: [
                                                GestureDetector(
                                                    onTap: () =>
                                                        widget.onSeek(ms),
                                                    child: Image.network(
                                                        widget.service.assetUrl(
                                                            f['imageUrl']
                                                                as String),
                                                        height: 125,
                                                        width: 235,
                                                        fit: BoxFit.contain,
                                                        errorBuilder: (_, __,
                                                                ___) =>
                                                            const SizedBox(
                                                                height: 125,
                                                                child: Center(
                                                                    child: Text(
                                                                        '图片暂不可用'))))),
                                                jump(ms),
                                                Text(
                                                    f['description'] as String),
                                                if (f['uncertain'] == true)
                                                  const Text('部分画面内容不确定'),
                                                for (final ocr
                                                    in f['ocr'] as List? ?? [])
                                                  SelectableText(
                                                      '${ocr['text']}${ocr['uncertain'] == true ? '（不确定）' : ''}'),
                                              ])))));
                        })),
              ]);
        }),
        ExpansionTile(
            tilePadding: EdgeInsets.zero,
            title: const Text('画面问答'),
            children: [
              TextField(
                  controller: time,
                  decoration:
                      const InputDecoration(labelText: '指定时间（可选，如 00:05）'),
                  readOnly: asking),
              TextField(
                  controller: question,
                  maxLength: 1000,
                  minLines: 1,
                  maxLines: 3,
                  readOnly: asking,
                  decoration: const InputDecoration(labelText: '询问画面、场景或文字')),
              if (errors['ask'] != null) Text(errors['ask']!),
              if (asking) const LinearProgressIndicator(),
              FilledButton(
                  onPressed: asking || !widget.service.hasSession ? null : ask,
                  child: Text(widget.service.hasSession ? '提问' : '登录后提问')),
              if (answer != null) ...[
                SelectableText(answer!['answer'] as String),
                if (answer!['uncertain'] == true)
                  const Text('部分结论不确定，请结合实际画面核对。'),
                Wrap(
                    children: (answer!['references'] as List? ?? [])
                        .map<Widget>((r) => jump((r['timeMs'] as num).toInt(),
                            label:
                                '画面 ${mediaClock((r['timeMs'] as num).toInt())}'))
                        .toList()),
              ],
            ]),
      ]);
}
