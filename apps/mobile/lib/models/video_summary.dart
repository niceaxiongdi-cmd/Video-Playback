import 'video_playback.dart';

class VideoSummary {
  const VideoSummary({
    required this.id,
    required this.title,
    required this.creator,
    required this.description,
    required this.category,
    required this.poster,
    this.media,
    this.status,
    this.openFilm,
    this.creatorUid,
  });

  factory VideoSummary.fromJson(Map<String, dynamic> json) => VideoSummary(
        id: json['id'] as String,
        title: json['title'] as String,
        creator: json['creator'] as String,
        description: json['description'] as String? ?? '',
        category: json['categorySlug'] as String?,
        poster: json['posterUrl'] as String?,
        media: json['mediaUrl'] as String?,
        status: json['status'] as String?,
        creatorUid: json['creatorUid'] as String?,
      );

  factory VideoSummary.fromOpenFilm(Map<String, dynamic> json) => VideoSummary(
        id: json['id'] as String,
        title: json['title'] as String,
        creator: json['creator'] as String,
        description: json['description'] as String? ?? '',
        category: json['categorySlug'] as String?,
        poster: json['cover'] as String?,
        media: json['clip'] as String?,
        openFilm: OpenFilmInfo.fromJson(json),
      );

  final String id;
  final String title;
  final String creator;
  final String? creatorUid;
  final String description;
  final String? category;
  final String? poster;
  final String? media;
  final String? status;
  final OpenFilmInfo? openFilm;
}

class OpenFilmInfo {
  const OpenFilmInfo({
    required this.renditions,
    required this.credit,
    required this.source,
    required this.license,
    required this.licenseUrl,
  });

  factory OpenFilmInfo.fromJson(Map<String, dynamic> json) {
    final license = json['license'] as Map<String, dynamic>;
    return OpenFilmInfo(
      renditions: VideoRenditions.fromJson({'items': json['qualities']}),
      credit: json['credit'] as String,
      source: json['source'] as String,
      license: license['label'] as String,
      licenseUrl: license['url'] as String?,
    );
  }

  final VideoRenditions renditions;
  final String credit;
  final String source;
  final String license;
  final String? licenseUrl;
}
