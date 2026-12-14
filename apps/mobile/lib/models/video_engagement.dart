class VideoEngagement {
  const VideoEngagement({
    this.liked = false,
    this.likeCount = 0,
    this.favoriteCount = 0,
    this.shareCount = 0,
    this.favorited = false,
  });

  factory VideoEngagement.fromJson(Map<String, dynamic> json) => VideoEngagement(
        liked: json['liked'] == true,
        likeCount: json['likeCount'] as int? ?? 0,
        favoriteCount: json['favoriteCount'] as int? ?? 0,
        shareCount: json['shareCount'] as int? ?? 0,
        favorited: json['favorited'] == true,
      );

  final bool liked;
  final int likeCount;
  final int favoriteCount;
  final int shareCount;
  final bool favorited;

  VideoEngagement copyWith({
    bool? liked,
    int? likeCount,
    int? favoriteCount,
    int? shareCount,
    bool? favorited,
  }) =>
      VideoEngagement(
        liked: liked ?? this.liked,
        likeCount: likeCount ?? this.likeCount,
        favoriteCount: favoriteCount ?? this.favoriteCount,
        shareCount: shareCount ?? this.shareCount,
        favorited: favorited ?? this.favorited,
      );
}
