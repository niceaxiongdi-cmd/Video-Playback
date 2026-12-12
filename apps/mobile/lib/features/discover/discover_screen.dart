import 'package:flutter/material.dart';

import '../../common/video_feed.dart';
import '../../services/soraplay_service.dart';

class DiscoverScreen extends StatelessWidget {
  const DiscoverScreen(
      {super.key, required this.openSearch, required this.service});

  final VoidCallback openSearch;
  final SoraPlayService service;

  @override
  Widget build(BuildContext context) =>
      VideoFeed(openSearch: openSearch, service: service);
}
