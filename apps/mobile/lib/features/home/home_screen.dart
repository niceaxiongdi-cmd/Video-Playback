import 'package:flutter/material.dart';

import '../../common/video_feed.dart';
import '../../services/soraplay_service.dart';

class HomeScreen extends StatelessWidget {
  const HomeScreen({
    super.key,
    required this.service,
    required this.openDiscover,
  });

  final SoraPlayService service;
  final VoidCallback openDiscover;

  @override
  Widget build(BuildContext context) =>
      VideoFeed(service: service, openDiscover: openDiscover);
}
