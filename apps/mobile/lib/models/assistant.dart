class KnowledgeCitation {
  const KnowledgeCitation(
      {required this.id,
      required this.number,
      required this.title,
      required this.section,
      required this.excerpt,
      this.cited = false});
  factory KnowledgeCitation.fromJson(Map json) => KnowledgeCitation(
      id: json['id'] as String,
      number: json['number'] as int,
      title: json['title'] as String,
      section: json['section'] as String,
      excerpt: json['excerpt'] as String,
      cited: json['cited'] == true);
  final String id, title, section, excerpt;
  final int number;
  final bool cited;
}

class AssistantEvent {
  const AssistantEvent(this.type, this.text,
      {this.mode, this.citations = const []});
  factory AssistantEvent.fromJson(Map json) =>
      AssistantEvent(json['type'] as String, json['text'] as String? ?? '',
          mode: json['mode'] as String?,
          citations: (json['citations'] as List? ?? [])
              .map((e) => KnowledgeCitation.fromJson(e as Map))
              .toList());
  final String type, text;
  final String? mode;
  final List<KnowledgeCitation> citations;
}

class TranscriptCue {
  const TranscriptCue(this.startMs, this.endMs, this.text);
  factory TranscriptCue.fromJson(Map json) => TranscriptCue(
      (json['startMs'] as num).toInt(),
      (json['endMs'] as num).toInt(),
      json['text'] as String);
  final int startMs, endMs;
  final String text;
}

String mediaClock(int ms) {
  final seconds = ms ~/ 1000;
  final m = (seconds ~/ 60 % 60).toString().padLeft(2, '0');
  final s = (seconds % 60).toString().padLeft(2, '0');
  return seconds >= 3600 ? '${seconds ~/ 3600}:$m:$s' : '$m:$s';
}

int? mediaTime(String text) {
  if (!RegExp(r'^\d{1,3}:\d{2}(:\d{2})?$').hasMatch(text.trim())) return null;
  final parts = text.trim().split(':').map(int.parse).toList();
  if (parts.skip(1).any((v) => v >= 60)) return null;
  return parts.fold<int>(0, (seconds, value) => seconds * 60 + value) * 1000;
}
