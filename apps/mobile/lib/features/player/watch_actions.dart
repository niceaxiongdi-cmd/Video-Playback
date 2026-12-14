import 'package:flutter/material.dart';

import '../../core/app_theme.dart';
import '../../models/video_engagement.dart';

/// 播放页标题下方的点赞 / 收藏 / 分享操作条，同时显示三项计数。
class WatchActionBar extends StatelessWidget {
  const WatchActionBar({
    super.key,
    required this.engagement,
    required this.busy,
    required this.onLike,
    required this.onFavorite,
    required this.onShare,
  });

  final VideoEngagement engagement;
  final bool busy;
  final VoidCallback onLike;
  final VoidCallback onFavorite;
  final VoidCallback onShare;

  @override
  Widget build(BuildContext context) => Container(
        height: 50,
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(15),
          border: Border.all(color: soraLine),
        ),
        clipBehavior: Clip.antiAlias,
        child: Row(
          children: [
            _Action(
              icon: engagement.liked
                  ? Icons.thumb_up_alt_rounded
                  : Icons.thumb_up_alt_outlined,
              label: engagement.liked ? '已点赞' : '点赞',
              count: engagement.likeCount,
              active: engagement.liked,
              onTap: busy ? null : onLike,
            ),
            const _Divider(),
            _Action(
              icon: engagement.favorited
                  ? Icons.bookmark_rounded
                  : Icons.bookmark_border_rounded,
              label: engagement.favorited ? '已收藏' : '收藏',
              count: engagement.favoriteCount,
              active: engagement.favorited,
              onTap: busy ? null : onFavorite,
            ),
            const _Divider(),
            _Action(
              icon: Icons.ios_share_rounded,
              label: '分享',
              count: engagement.shareCount,
              active: false,
              onTap: busy ? null : onShare,
            ),
          ],
        ),
      );
}

class _Action extends StatelessWidget {
  const _Action({
    required this.icon,
    required this.label,
    required this.count,
    required this.active,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final int count;
  final bool active;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final color = active ? soraPink : soraInk;
    return Expanded(
      child: InkWell(
        onTap: onTap,
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon, size: 18, color: color),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: active ? FontWeight.w800 : FontWeight.w600,
                  color: color,
                ),
              ),
            ),
            const SizedBox(width: 5),
            Text(
              '$count',
              style: const TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: soraMuted,
                fontFeatures: [FontFeature.tabularFigures()],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Divider extends StatelessWidget {
  const _Divider();

  @override
  Widget build(BuildContext context) =>
      Container(width: 1, height: 22, color: soraLine);
}
