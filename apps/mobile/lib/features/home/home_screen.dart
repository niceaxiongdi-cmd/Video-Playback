import 'package:flutter/material.dart';

import '../../common/video_feed.dart';
import '../../services/soraplay_service.dart';

class HomeScreen extends StatelessWidget {
  const HomeScreen({
    super.key,
    required this.openSearch,
    required this.service,
    required this.openDiscover,
  });

  final VoidCallback openSearch;
  final SoraPlayService service;
  final VoidCallback openDiscover;

  @override
  Widget build(BuildContext context) => VideoFeed(
      openSearch: openSearch, service: service, openDiscover: openDiscover);
}
