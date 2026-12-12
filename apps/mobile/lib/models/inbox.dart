class ChatPeer {
  const ChatPeer({required this.uid, required this.name, this.avatar});

  factory ChatPeer.fromJson(Map<String, dynamic> json) => ChatPeer(
        uid: json['uid'] as String,
        name: json['displayName'] as String,
        avatar: json['avatarUrl'] as String?,
      );

  final String uid;
  final String name;
  final String? avatar;
}

class DirectMessage {
  const DirectMessage({
    required this.id,
    required this.senderUid,
    required this.body,
    required this.timestamp,
    this.voiceSeconds,
    this.cinemaPath,
  });

  factory DirectMessage.fromJson(Map<String, dynamic> json) => DirectMessage(
        id: json['id'] as String,
        senderUid: json['sender']['uid'] as String,
        body: json['body'] as String,
        timestamp: DateTime.parse(json['createdAt'] as String).toLocal(),
        voiceSeconds: json['voiceSeconds'] as int?,
        cinemaPath: json['cinemaPath'] as String?,
      );

  final String id;
  final String senderUid;
  final String body;
  final DateTime timestamp;
  final int? voiceSeconds;
  final String? cinemaPath;
}

class InboxConversation {
  const InboxConversation(
      {required this.peer, required this.latest, this.unread = 0});

  factory InboxConversation.fromJson(Map<String, dynamic> json) =>
      InboxConversation(
        peer: ChatPeer.fromJson(json['peer'] as Map<String, dynamic>),
        latest: DirectMessage.fromJson(json['latest'] as Map<String, dynamic>),
        unread: json['unread'] as int? ?? 0,
      );

  final ChatPeer peer;
  final DirectMessage latest;
  final int unread;
}

class ReviewNotice {
  const ReviewNotice({
    required this.id,
    required this.title,
    required this.approved,
    required this.read,
    required this.timestamp,
  });

  factory ReviewNotice.fromJson(Map<String, dynamic> json) => ReviewNotice(
        id: json['id'] as String,
        title: json['title'] as String,
        approved: json['approved'] as bool,
        read: json['readAt'] != null,
        timestamp: DateTime.parse(json['createdAt'] as String).toLocal(),
      );

  final String id;
  final String title;
  final bool approved;
  final bool read;
  final DateTime timestamp;
}
