class Account {
  const Account({
    required this.uid,
    required this.name,
    required this.bio,
    required this.following,
    required this.followers,
    this.avatar,
  });

  factory Account.fromJson(Map<String, dynamic> json) => Account(
        uid: json['uid'] as String,
        name: json['displayName'] as String,
        bio: json['bio'] as String? ?? '',
        following: json['followingCount'] as int,
        followers: json['followerCount'] as int,
        avatar: json['avatarUrl'] as String?,
      );

  final String uid;
  final String name;
  final String bio;
  final int following;
  final int followers;
  final String? avatar;
}
