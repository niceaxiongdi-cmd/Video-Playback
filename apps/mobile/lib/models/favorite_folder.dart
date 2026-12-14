class FavoriteFolder {
  const FavoriteFolder({
    required this.id,
    required this.name,
    required this.videoIds,
  });

  factory FavoriteFolder.fromJson(Map<String, dynamic> json) => FavoriteFolder(
        id: json['id'] as String,
        name: json['name'] as String,
        videoIds: (json['videoIds'] as List? ?? const [])
            .cast<String>()
            .toList(growable: false),
      );

  final String id;
  final String name;
  final List<String> videoIds;

  FavoriteFolder copyWith({List<String>? videoIds}) => FavoriteFolder(
        id: id,
        name: name,
        videoIds: videoIds ?? this.videoIds,
      );
}
