import 'package:flutter/material.dart';

import '../../common/page_status.dart';
import '../../common/video_tile.dart';
import '../../models/video_summary.dart';
import '../../services/soraplay_service.dart';
import '../player/player_screen.dart';

class WatchTogetherScreen extends StatefulWidget {
  const WatchTogetherScreen({
    super.key,
    required this.service,
    required this.roomId,
  });

  final SoraPlayService service;
  final String roomId;

  @override
  State<WatchTogetherScreen> createState() => _WatchTogetherScreenState();
}

class _WatchTogetherScreenState extends State<WatchTogetherScreen> {
  late Future<VideoSummary> invitation =
      widget.service.invitedVideo(widget.roomId);

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('一起看邀请')),
        body: FutureBuilder(
          future: invitation,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const Center(child: CircularProgressIndicator());
            }
            final video = snapshot.data;
            if (video == null) {
              return PageStatus(
                icon: Icons.group_off_outlined,
                title: '邀请暂不可用',
                detail: snapshot.error.toString(),
                action: OutlinedButton(
                  onPressed: () => setState(
                    () =>
                        invitation = widget.service.invitedVideo(widget.roomId),
                  ),
                  child: const Text('重试'),
                ),
              );
            }
            return ListView(
              padding: const EdgeInsets.all(18),
              children: [
                VideoTile(
                  video: video,
                  service: widget.service,
                  onTap: () =>
                      Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (context) =>
                        PlayerScreen(video: video, service: widget.service),
                  )),
                ),
                const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 8),
                  child: Text('当前可单独观看此视频，一起看房间请在网页版加入。'),
                ),
              ],
            );
          },
        ),
      );
}
