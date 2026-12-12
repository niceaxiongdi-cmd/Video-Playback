import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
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
  MethodChannel? channel;
  Timer? timer;
  Timer? prepareDeadline;
  bool reading = false;
  bool terminalFailure = false;

  @override
  void initState() {
    super.initState();
    prepareDeadline = Timer(const Duration(seconds: 20), _reportFailure);
  }

  void _onCreated(int id) {
    if (!mounted || terminalFailure) return;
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
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => PlatformViewLink(
        viewType: 'soraplay/video',
        surfaceFactory: (context, controller) => AndroidViewSurface(
          controller: controller as AndroidViewController,
          gestureRecognizers: const <Factory<OneSequenceGestureRecognizer>>{},
          hitTestBehavior: PlatformViewHitTestBehavior.transparent,
        ),
        onCreatePlatformView: (params) {
          final native = PlatformViewsService.initSurfaceAndroidView(
            id: params.id,
            viewType: 'soraplay/video',
            layoutDirection: Directionality.of(context),
            creationParams: {
              'url': widget.source.url.toString(),
              'cookie': widget.source.headers['Cookie'],
              'position': widget.position,
              'playing': widget.playing,
            },
            creationParamsCodec: const StandardMessageCodec(),
            onFocus: () => params.onFocusChanged(true),
          );
          native.addOnPlatformViewCreatedListener(params.onPlatformViewCreated);
          native.addOnPlatformViewCreatedListener(_onCreated);
          unawaited(
              native.create().catchError((Object error) => _reportFailure()));
          return native;
        },
      );
}
