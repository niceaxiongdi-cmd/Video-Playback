typedef PlaybackSource = ({Uri url, Map<String, String> headers});

class VideoEpisode {
  const VideoEpisode(
      {required this.id, required this.number, required this.title});

  factory VideoEpisode.fromJson(Map<String, dynamic> json) => VideoEpisode(
        id: json['id'] as String,
        number: json['episodeNumber'] as int,
        title: json['title'] as String,
      );

  final String id;
  final int number;
  final String title;
}

class VideoRenditions {
  const VideoRenditions({this.paths = const {}, this.processing = false});

  factory VideoRenditions.fromJson(Map<String, dynamic> json) {
    final items = (json['items'] as List).cast<Map<String, dynamic>>();
    return VideoRenditions(
      paths: Map.unmodifiable({
        for (final item in items) item['height'] as int: item['src'] as String,
      }),
      processing: json['processing'] == true,
    );
  }

  final Map<int, String> paths;
  final bool processing;

  List<int> get heights => paths.keys.toList()..sort();

  String? source(String? original, int? height) {
    if (height != null) return paths[height];
    final candidates = heights.where((value) => value <= 1080);
    return candidates.isEmpty ? original : paths[candidates.last];
  }
}
