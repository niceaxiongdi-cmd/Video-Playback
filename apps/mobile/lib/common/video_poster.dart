import 'package:flutter/material.dart';

import '../core/app_theme.dart';
import '../models/video_summary.dart';
import '../services/soraplay_service.dart';

class VideoPoster extends StatelessWidget {
  const VideoPoster({
    super.key,
    required this.video,
    required this.service,
    this.fit = BoxFit.cover,
  });

  final VideoSummary video;
  final SoraPlayService service;
  final BoxFit fit;

  static const _placeholder = DecoratedBox(
    decoration: BoxDecoration(gradient: soraGradient),
    child: Center(
      child: Icon(Icons.movie_outlined, size: 30, color: soraPink),
    ),
  );

  Widget _showFrame(
          BuildContext context, Widget image, int? frame, bool loaded) =>
      frame == null && !loaded ? _placeholder : image;

  Widget _networkPoster() {
    final poster = video.poster;
    if (poster == null) return _placeholder;
    return Image.network(
      service.assetUrl(poster),
      headers: service.posterHeaders(poster),
      fit: fit,
      frameBuilder: _showFrame,
      errorBuilder: (_, __, ___) => _placeholder,
    );
  }

  @override
  Widget build(BuildContext context) {
    return AspectRatio(
      aspectRatio: 16 / 9,
      child: video.openFilm == null
          ? _networkPoster()
          : Image.asset(
              video.id == 'spring-beyond'
                  ? 'assets/sora-hero.webp'
                  : 'assets/open-film-covers/${video.id}.jpg',
              fit: fit,
              frameBuilder: _showFrame,
              errorBuilder: (_, __, ___) => _networkPoster(),
            ),
    );
  }
}
