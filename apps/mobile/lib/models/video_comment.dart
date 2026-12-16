class VideoComment {
  const VideoComment({
    required this.id,
    required this.parentId,
    required this.body,
    required this.authorId,
    required this.authorName,
    required this.createdAt,
    this.isAssistant = false,
    this.assistantStatus,
    this.replyToName,
    this.hasConversation = false,
    this.replyCount = 0,
    this.likeCount = 0,
    this.dislikeCount = 0,
    this.reaction,
  });

  factory VideoComment.fromJson(Map<String, dynamic> json) {
    final author = json['author'] as Map? ?? const {};
    return VideoComment(
      id: json['id'] as String,
      parentId: json['parentId'] as String?,
      hasConversation: json['hasConversation'] == true,
      replyToName: json['replyToName'] as String?,
      body: json['body'] as String? ?? '',
      authorId: author['id'] as String? ?? '',
      isAssistant: author['isAssistant'] == true,
      assistantStatus: json['assistantStatus'] as String?,
      authorName: author['displayName'] as String? ?? 'YohoPlay 用户',
      createdAt:
          DateTime.tryParse(json['createdAt'] as String? ?? '')?.toLocal() ??
              DateTime.now(),
      replyCount: json['replyCount'] as int? ?? 0,
      likeCount: json['likeCount'] as int? ?? 0,
      dislikeCount: json['dislikeCount'] as int? ?? 0,
      reaction: json['reaction'] as String?,
    );
  }

  final String id;
  final String? parentId;
  final String body;
  final String? replyToName;
  final bool hasConversation;
  final String authorId;
  final String authorName;
  final bool isAssistant;
  final String? assistantStatus;
  final DateTime createdAt;
  final int replyCount;
  final int likeCount;
  final int dislikeCount;

  /// `like`、`dislike` 或 null（未表态）。
  final String? reaction;

  bool get isReply => parentId != null;

  VideoComment copyWith({
    String? assistantStatus,
    int? replyCount,
    int? likeCount,
    int? dislikeCount,
    String? reaction,
    bool clearReaction = false,
  }) =>
      VideoComment(
        id: id,
        parentId: parentId,
        body: body,
        replyToName: replyToName,
        hasConversation: hasConversation,
        authorId: authorId,
        authorName: authorName,
        isAssistant: isAssistant,
        assistantStatus: assistantStatus ?? this.assistantStatus,
        createdAt: createdAt,
        replyCount: replyCount ?? this.replyCount,
        likeCount: likeCount ?? this.likeCount,
        dislikeCount: dislikeCount ?? this.dislikeCount,
        reaction: clearReaction ? null : reaction ?? this.reaction,
      );
}

class VideoCommentPage {
  const VideoCommentPage({
    required this.items,
    required this.page,
    required this.pageSize,
    required this.total,
    required this.commentCount,
    this.preview = false,
  });

  factory VideoCommentPage.fromJson(Map<String, dynamic> json) =>
      VideoCommentPage(
        items: (json['items'] as List? ?? const [])
            .cast<Map<String, dynamic>>()
            .map(VideoComment.fromJson)
            .toList(),
        page: json['page'] as int? ?? 1,
        pageSize: json['pageSize'] as int? ?? 10,
        total: json['total'] as int? ?? 0,
        commentCount: json['commentCount'] as int? ?? json['total'] as int? ?? 0,
        preview: json['preview'] == true,
      );

  final List<VideoComment> items;
  final int page;
  final int pageSize;
  final int total;
  final int commentCount;
  final bool preview;

  bool get hasMore => page * pageSize < total;
}

class CommentReactionResult {
  const CommentReactionResult({
    required this.likeCount,
    required this.dislikeCount,
    required this.reaction,
  });

  factory CommentReactionResult.fromJson(Map<String, dynamic> json) =>
      CommentReactionResult(
        likeCount: json['likeCount'] as int? ?? 0,
        dislikeCount: json['dislikeCount'] as int? ?? 0,
        reaction: json['reaction'] as String?,
      );

  final int likeCount;
  final int dislikeCount;
  final String? reaction;
}
