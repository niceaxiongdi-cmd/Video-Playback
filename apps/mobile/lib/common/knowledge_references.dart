import 'package:flutter/material.dart';
import '../models/assistant.dart';
import '../services/soraplay_service.dart';

class KnowledgeReferences extends StatefulWidget {
  const KnowledgeReferences(
      {super.key, required this.citations, required this.service});
  final List<KnowledgeCitation> citations;
  final SoraPlayService service;
  @override
  State<KnowledgeReferences> createState() => _KnowledgeReferencesState();
}

class _KnowledgeReferencesState extends State<KnowledgeReferences> {
  final originals = <String, String>{};
  @override
  Widget build(BuildContext context) => widget.citations.isEmpty
      ? const SizedBox.shrink()
      : ExpansionTile(
          tilePadding: EdgeInsets.zero,
          title: Text(widget.citations.any((c) => c.cited) ? '引用来源' : '检索参考资料',
              style: const TextStyle(fontSize: 13)),
          children: widget.citations
              .map((c) => ExpansionTile(
                      title: Text('[${c.number}] ${c.title}',
                          style: const TextStyle(fontSize: 13)),
                      subtitle:
                          Text(c.cited ? c.section : '${c.section} · 检索参考'),
                      children: [
                        SelectableText(c.excerpt),
                        TextButton(
                            onPressed: () async {
                              try {
                                final text = await widget.service
                                    .knowledgeEntry(c.title);
                                if (mounted) {
                                  setState(() => originals[c.id] = text);
                                }
                              } catch (_) {
                                if (mounted) {
                                  setState(() => originals[c.id] =
                                      '当前原文暂时无法读取，以上是回答使用的片段。');
                                }
                              }
                            },
                            child: const Text('查看当前原文')),
                        if (originals[c.id] != null)
                          SelectableText(originals[c.id]!),
                      ]))
              .toList());
}
