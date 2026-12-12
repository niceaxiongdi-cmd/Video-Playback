import 'package:flutter/material.dart';

import '../../common/video_feed.dart';
import '../../services/soraplay_service.dart';

class DiscoverScreen extends StatelessWidget {
  const DiscoverScreen({super.key, required this.service});

  final SoraPlayService service;

  @override
  Widget build(BuildContext context) => VideoFeed(service: service);
}
