import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../models/video_playback.dart';

typedef PlaybackStatus = ({
  bool ready,
  bool failed,
  bool hasFrame,
  bool playing,
  int position,
  int duration,
});

const idlePlayback = (
  ready: false,
  failed: false,
  hasFrame: false,
  playing: false,
  position: 0,
  duration: 0,
);

class AndroidVideoController {
  MethodChannel? _channel;

  Future<void> command(String method, [int? argument]) async {
    await _channel?.invokeMethod<void>(method, argument);
  }
}

class AndroidVideoSurface extends StatefulWidget {
  const AndroidVideoSurface({
    super.key,
    required this.source,
    required this.position,
    required this.playing,
    required this.controller,
    required this.onStatus,
  });

  final PlaybackSource source;
  final int position;
  final bool playing;
  final AndroidVideoController controller;
  final ValueChanged<PlaybackStatus> onStatus;

  @override
  State<AndroidVideoSurface> createState() => _AndroidVideoSurfaceState();
}

class _AndroidVideoSurfaceState extends State<AndroidVideoSurface> {
  static const registry = MethodChannel('soraplay/video');
  MethodChannel? channel;
  int? textureId;
  double aspectRatio = 16 / 9;
  Timer? timer;
  Timer? prepareDeadline;
  bool reading = false;
  bool terminalFailure = false;

  @override
  void initState() {
    super.initState();
    prepareDeadline = Timer(const Duration(seconds: 20), _reportFailure);
    unawaited(_createTexture());
  }

  Future<void> _createTexture() async {
    final int? id;
    try {
      id = await registry.invokeMethod<int>('create', {
        'url': widget.source.url.toString(),
        'cookie': widget.source.headers['Cookie'],
        'position': widget.position,
        'playing': widget.playing,
      });
    } on PlatformException {
      _reportFailure();
      return;
    } on MissingPluginException {
      _reportFailure();
      return;
    }
    if (id == null) {
      _reportFailure();
      return;
    }
    if (!mounted || terminalFailure) {
      await registry.invokeMethod<void>('dispose', id);
      return;
    }
    setState(() => textureId = id);
    final created = MethodChannel('soraplay/video/$id');
    channel = created;
    widget.controller._channel = created;
    timer = Timer.periodic(const Duration(milliseconds: 400), (_) => _read());
    _read();
  }

  Future<void> _read() async {
    if (reading) return;
    final current = channel;
    if (current == null) return;
    reading = true;
    try {
      final status = await current.invokeMapMethod<String, Object?>('status');
      if (!mounted || terminalFailure || status == null) return;
      final failed = status['failed'] == true;
      final ready = status['ready'] == true;
      if (failed || ready) prepareDeadline?.cancel();
      final width = status['width'] as int? ?? 0;
      final height = status['height'] as int? ?? 0;
      if (width > 0 && height > 0 && aspectRatio != width / height) {
        setState(() => aspectRatio = width / height);
      }
      widget.onStatus((
        ready: ready,
        failed: failed,
        hasFrame: status['hasFrame'] == true,
        playing: status['playing'] == true,
        position: status['position'] as int,
        duration: status['duration'] as int,
      ));
      if (failed) timer?.cancel();
    } catch (error) {
      if (error is! PlatformException && error is! MissingPluginException) {
        rethrow;
      }
      _reportFailure();
    } finally {
      reading = false;
    }
  }

  void _reportFailure() {
    if (terminalFailure) return;
    terminalFailure = true;
    prepareDeadline?.cancel();
    timer?.cancel();
    if (mounted) {
      widget.onStatus((
        ready: false,
        failed: true,
        hasFrame: false,
        playing: false,
        position: 0,
        duration: 0,
      ));
    }
  }

  @override
  void dispose() {
    prepareDeadline?.cancel();
    timer?.cancel();
    if (widget.controller._channel == channel) {
      widget.controller._channel = null;
    }
    if (textureId != null) {
      unawaited(registry.invokeMethod<void>('dispose', textureId));
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final id = textureId;
    if (id == null) return const SizedBox.expand();
    return Center(
      child: AspectRatio(
        aspectRatio: aspectRatio,
        child: Texture(textureId: id),
      ),
    );
  }
}
