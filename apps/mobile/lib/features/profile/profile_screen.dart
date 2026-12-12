import 'package:flutter/material.dart';

import '../../common/page_status.dart';
import '../../core/api_client.dart';
import '../../core/app_theme.dart';
import '../../models/account.dart';
import '../../models/video_summary.dart';
import '../../providers/session_controller.dart';
import '../../services/soraplay_service.dart';
import '../auth/account_sign_in.dart';
import '../player/player_screen.dart';
import 'edit_profile_screen.dart';

class ProfileScreen extends StatefulWidget {
  const ProfileScreen(
      {super.key, required this.session, required this.service});

  final SessionController session;
  final SoraPlayService service;

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  bool busy = false;
  String? error;

  Future<void> _submit(Future<void> Function() action) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (failure) {
      if (mounted) setState(() => error = failure.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _refreshProfile() async {
    if (busy) return;
    if (error != null) setState(() => error = null);
    try {
      await widget.session.refreshProfile();
    } on ApiException catch (failure) {
      if (mounted) setState(() => error = failure.message);
    }
  }

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
        valueListenable: widget.session,
        builder: (context, account, _) {
          final content = ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(18, 12, 18, 24),
            children: [
              if (account == null)
                AccountSignIn(session: widget.session, service: widget.service)
              else
                ..._account(account),
              if (error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    error!,
                    style:
                        TextStyle(color: Theme.of(context).colorScheme.error),
                  ),
                ),
            ],
          );
          return Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 640),
              child: account == null
                  ? content
                  : RefreshIndicator(
                      onRefresh: _refreshProfile, child: content),
            ),
          );
        },
      );

  List<Widget> _account(Account account) => [
        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            gradient: soraGradient,
            borderRadius: BorderRadius.circular(22),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  CircleAvatar(
                    radius: 29,
                    backgroundColor: Colors.white,
                    foregroundColor: soraPink,
                    foregroundImage: account.avatar == null
                        ? null
                        : NetworkImage(
                            widget.service.assetUrl(account.avatar!)),
                    child: Text(
                      account.name.characters.firstOrNull?.toUpperCase() ?? 'S',
                      style: const TextStyle(
                          fontSize: 23, fontWeight: FontWeight.w800),
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(account.name,
                            style: Theme.of(context)
                                .textTheme
                                .titleLarge
                                ?.copyWith(
                                  fontWeight: FontWeight.w800,
                                )),
                        Text('UID ${account.uid}',
                            style: const TextStyle(color: soraMuted)),
                      ],
                    ),
                  ),
                ],
              ),
              if (account.bio.trim().isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 14),
                  child: Text(account.bio),
                ),
              const SizedBox(height: 16),
              Wrap(
                spacing: 24,
                runSpacing: 6,
                children: [
                  Text('关注 ${account.following}',
                      style: const TextStyle(fontWeight: FontWeight.w700)),
                  Text('粉丝 ${account.followers}',
                      style: const TextStyle(fontWeight: FontWeight.w700)),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        Material(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          clipBehavior: Clip.antiAlias,
          child: ListTile(
            leading: const Icon(Icons.edit_outlined, color: soraPink),
            title: const Text('修改资料'),
            trailing: const Icon(Icons.chevron_right),
            onTap: busy
                ? null
                : () => Navigator.of(context).push(MaterialPageRoute<void>(
                      builder: (context) => EditProfileScreen(
                        account: account,
                        session: widget.session,
                      ),
                    )),
          ),
        ),
        const SizedBox(height: 8),
        Material(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          clipBehavior: Clip.antiAlias,
          child: ListTile(
            leading: const Icon(Icons.video_library_outlined, color: soraPink),
            title: const Text('我的投稿'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
              builder: (context) => _MySubmissions(service: widget.service),
            )),
          ),
        ),
        const SizedBox(height: 16),
        OutlinedButton.icon(
          onPressed: busy ? null : () => _submit(widget.session.logout),
          icon: const Icon(Icons.logout_rounded),
          label: Text(busy ? '正在退出' : '退出登录'),
        ),
      ];
}

class _MySubmissions extends StatefulWidget {
  const _MySubmissions({required this.service});

  final SoraPlayService service;

  @override
  State<_MySubmissions> createState() => _MySubmissionsState();
}

class _MySubmissionsState extends State<_MySubmissions> {
  late Future<List<VideoSummary>> videos = widget.service.myVideos();

  Future<void> _refresh() async {
    final next = widget.service.myVideos();
    setState(() => videos = next);
    try {
      await next;
    } catch (_) {
      // The page displays the request error.
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('我的投稿')),
        body: FutureBuilder<List<VideoSummary>>(
          future: videos,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const Center(child: CircularProgressIndicator());
            }
            if (snapshot.hasError) {
              return PageStatus(
                icon: Icons.cloud_off_outlined,
                title: '投稿列表加载失败',
                detail: snapshot.error.toString(),
                action: OutlinedButton(
                    onPressed: _refresh, child: const Text('重试')),
              );
            }
            final items = snapshot.data!;
            if (items.isEmpty) {
              return const PageStatus(
                icon: Icons.video_library_outlined,
                title: '暂无投稿',
              );
            }
            return RefreshIndicator(
              onRefresh: _refresh,
              child: ListView.separated(
                padding: const EdgeInsets.all(18),
                physics: const AlwaysScrollableScrollPhysics(),
                itemCount: items.length,
                separatorBuilder: (context, index) => const SizedBox(height: 8),
                itemBuilder: (context, index) {
                  final video = items[index];
                  final published = video.status == 'PUBLISHED';
                  return Card(
                    margin: EdgeInsets.zero,
                    child: ListTile(
                      leading: const Icon(Icons.movie_outlined),
                      title: Text(video.title),
                      subtitle: Text(switch (video.status) {
                        'PUBLISHED' => '已发布',
                        'READY' => '待审核',
                        'REJECTED' => '未通过审核',
                        'DRAFT' => '草稿',
                        _ => '处理中',
                      }),
                      trailing:
                          published ? const Icon(Icons.chevron_right) : null,
                      onTap: published
                          ? () => Navigator.of(context)
                                  .push(MaterialPageRoute<void>(
                                builder: (context) => PlayerScreen(
                                    video: video, service: widget.service),
                              ))
                          : null,
                    ),
                  );
                },
              ),
            );
          },
        ),
      );
}
