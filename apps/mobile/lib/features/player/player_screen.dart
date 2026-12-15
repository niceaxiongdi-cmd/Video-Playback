import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../common/video_poster.dart';
import '../../common/video_tile.dart';
import '../../core/api_client.dart';
import '../../core/app_theme.dart';
import '../../models/video_engagement.dart';
import '../../models/video_playback.dart';
import '../../models/video_summary.dart';
import '../../models/assistant.dart';
import '../../services/soraplay_service.dart';
import '../watch_together/cinema_room.dart';
import '../watch_together/cinema_chat.dart';
import 'android_video_surface.dart';
import 'favorite_folder_sheet.dart';
import 'video_comments.dart';
import 'watch_actions.dart';
import 'video_assistant_panel.dart';

class PlayerScreen extends StatefulWidget {
  const PlayerScreen(
      {super.key, this.roomId, required this.video, required this.service});

  final String? roomId;
  final VideoSummary video;
  final SoraPlayService service;

  @override
  State<PlayerScreen> createState() => _PlayerScreenState();
}

class _PlayerScreenState extends State<PlayerScreen>
    with WidgetsBindingObserver, SingleTickerProviderStateMixin {
  late VideoSummary video = widget.video;
  late String selectedId = video.id;
  late final Future<List<VideoEpisode>> episodes =
      widget.video.openFilm == null && widget.roomId == null
          ? widget.service.episodes(widget.video.id)
          : Future.value(const []);
  Future<List<VideoSummary>>? recommendations;
  late final TabController tabs = TabController(length: 2, vsync: this);
  VideoEngagement engagement = const VideoEngagement();
  bool liking = false;
  int commentCount = 0;
  final controller = AndroidVideoController();
  VideoRenditions renditions = const VideoRenditions();
  PlaybackStatus status = idlePlayback;
  List<TranscriptCue> subtitleCues = [];
  bool captionsEnabled = false;
  PlaybackSource? source;
  Object? sourceError;
  Object? loadError;
  int? quality;
  int revision = 0;
  int videoRequest = 0;
  int resumePosition = 0;
  bool resumePlaying = false;
  bool loadingDetails = true;
  bool preparingSource = false;
  bool refreshingQualities = false;
  bool fullscreen = false;
  bool orientationOverridden = false;
  bool inForeground = true;
  bool controlsVisible = true;
  bool qualityMenuOpen = false;
  final qualityRegion = Object();
  Timer? controlsTimer;
  double? dragPosition;

  CinemaRoom? room;
  bool creating = false;
  int appliedRate = 100;
  Timer? driftCheck;
  void notice(String text) {
    if (mounted) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(text)));
    }
  }

  Future<void> createRoom() async {
    if (creating) return;
    setState(() => creating = true);
    try {
      final id = await widget.service.createCinema(video.id, status.position);
      if (!mounted) return;
      await _command('pause');
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute<void>(
          builder: (_) =>
              PlayerScreen(video: video, service: widget.service, roomId: id)));
    } catch (e) {
      notice(e.toString());
    } finally {
      if (mounted) setState(() => creating = false);
    }
  }

  void syncRoom({bool drift = false}) {
    final r = room;
    if (!mounted ||
        !inForeground ||
        r == null ||
        !r.connected ||
        r.playback == null ||
        !status.ready ||
        dragPosition != null) return;
    final target = r.position.clamp(0, status.duration);
    final ended = status.duration > 0 && target >= status.duration;
    final rate = (r.rate * 100).round();
    if (rate != appliedRate) {
      appliedRate = rate;
      unawaited(_command('rate', rate));
    }
    if ((target - status.position).abs() > (drift ? 1400 : 350)) {
      unawaited(_command('seek', target));
    }
    if (ended && r.playing && r.host) r.seek(status.duration, play: false);
    final run = r.playing && !ended;
    if (run != status.playing) unawaited(_command(run ? 'play' : 'pause'));
  }

  void togglePlay() {
    final r = room;
    if (r == null) {
      _command(status.playing ? 'pause' : 'play');
      return;
    }
    if (!status.playing &&
        status.duration > 0 &&
        r.position >= status.duration) {
      if (r.host) {
        r.seek(0, play: true);
      } else {
        notice('请房主重新播放');
      }
      return;
    }
    r.send({'type': 'set-playing', 'playing': !status.playing});
  }

  bool get isAndroid => defaultTargetPlatform == TargetPlatform.android;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    if (widget.roomId != null) {
      room = CinemaRoom(widget.service, widget.roomId!, syncRoom, notice);
      room!.addListener(_roomUpdated);
      room!.connect();
      driftCheck = Timer.periodic(
          const Duration(seconds: 4), (_) => syncRoom(drift: true));
    }
    _openVideo(selectedId);
  }

  void _roomUpdated() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    driftCheck?.cancel();
    room?.dispose();
    controlsTimer?.cancel();
    tabs.dispose();
    if (orientationOverridden) {
      unawaited(SystemChrome.setPreferredOrientations(const []));
      if (fullscreen) {
        unawaited(SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge));
      }
    }
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    inForeground = state == AppLifecycleState.resumed;
    if (!inForeground) unawaited(_command('pause'));
    if (state == AppLifecycleState.paused) room?.leaveVoice();
    if (inForeground) syncRoom();
  }

  Future<void> _openVideo(String id) async {
    final request = ++videoRequest;
    controlsTimer?.cancel();
    setState(() {
      lastProgressSync = 0;
      subtitleCues = [];
      captionsEnabled = false;
      selectedId = id;
      video = id == widget.video.id ? widget.video : video;
      loadingDetails = true;
      refreshingQualities = false;
      source = null;
      sourceError = null;
      preparingSource = false;
      quality = null;
      status = idlePlayback;
      controlsVisible = true;
      qualityMenuOpen = false;
      revision++;
      dragPosition = null;
      loadError = null;
      renditions = const VideoRenditions();
      recommendations = null;
      engagement = const VideoEngagement();
      commentCount = 0;
    });
    if (tabs.index != 0) tabs.index = 0;
    unawaited(_loadEngagement(id));
    unawaited(_loadCommentSummary(id));
    final film = widget.video.openFilm;
    final choices = film == null
        ? widget.service
            .renditions(id)
            .catchError((Object error) => const VideoRenditions())
        : Future.value(film.renditions);
    try {
      final details =
          film == null ? await widget.service.video(id) : widget.video;
      final available = await choices;
      if (!mounted || request != videoRequest) return;
      setState(() {
        video = details;
        renditions = available;
        loadingDetails = false;
        recommendations = room != null
            ? null
            : (film == null
                    ? widget.service.recommendations(id)
                    : widget.service.openFilms().then((films) =>
                        films.where((item) => item.id != id).take(30).toList()))
                .catchError((Object _) => <VideoSummary>[]);
        if (isAndroid) _loadSource(position: 0, playing: false);
      });
    } catch (error) {
      if (!mounted || request != videoRequest) return;
      setState(() {
        loadingDetails = false;
        loadError = error;
      });
    }
  }

  String _message(Object error, String fallback) =>
      error is ApiException && error.statusCode == 401
          ? '请先登录后再操作。'
          : error is ApiException
              ? error.message
              : fallback;

  Future<void> _loadEngagement(String id) async {
    final request = videoRequest;
    try {
      final value = await widget.service.engagement(id);
      if (!mounted || request != videoRequest) return;
      setState(() => engagement = value);
    } catch (_) {
      // 互动数据不可用时保持静默，播放与详情仍可正常使用。
    }
  }

  Future<void> _loadCommentSummary(String id) async {
    final request = videoRequest;
    try {
      final page = await widget.service.comments(id, limit: 1);
      if (!mounted || request != videoRequest) return;
      if (page.commentCount != commentCount) {
        setState(() => commentCount = page.commentCount);
      }
    } catch (_) {
      // 未登录或网络异常时，评论条数稍后由评论栏自行刷新。
    }
  }

  Future<void> _toggleLike() async {
    if (liking) return;
    if (video.openFilm != null) {
      notice('内置影片暂不支持点赞。');
      return;
    }
    setState(() => liking = true);
    try {
      final value = await widget.service.setLike(video.id, !engagement.liked);
      if (!mounted) return;
      setState(() => engagement = value);
    } catch (error) {
      if (mounted) notice(_message(error, '点赞失败，请稍后重试。'));
    } finally {
      if (mounted) setState(() => liking = false);
    }
  }

  Future<void> _openFavorites() async {
    final saved = await showFavoriteFolderSheet(
      context,
      service: widget.service,
      videoId: video.id,
    );
    if (!mounted || saved == null) return;
    await _loadEngagement(video.id);
  }

  Future<void> _share() async {
    try {
      final value = await widget.service.registerShare(video.id);
      await Clipboard.setData(
          ClipboardData(text: widget.service.watchUrl(video.id)));
      if (!mounted) return;
      setState(() => engagement = value);
      notice('已复制播放页链接。');
    } catch (error) {
      if (mounted) notice(_message(error, '分享失败，请稍后重试。'));
    }
  }

  void _loadSource({required int position, required bool playing}) {
    controlsTimer?.cancel();
    status = idlePlayback;
    controlsVisible = true;
    dragPosition = null;
    resumePosition = position;
    resumePlaying = playing;
    final request = ++revision;
    source = null;
    sourceError = null;
    final path = video.openFilm != null && quality == null
        ? video.media
        : renditions.source(video.media, quality);
    preparingSource = path != null;
    if (path != null) unawaited(_prepareSource(path, request));
  }

  Future<void> _prepareSource(String path, int request) async {
    try {
      final readySource = video.openFilm == null
          ? await widget.service.playbackSource(path)
          : await widget.service.openFilmSource(path);
      if (!mounted || revision != request) return;
      setState(() {
        source = readySource;
        preparingSource = false;
      });
    } catch (error) {
      if (!mounted || revision != request) return;
      setState(() {
        sourceError = error;
        preparingSource = false;
      });
    }
  }

  void _selectQuality(int? next) {
    setState(() {
      qualityMenuOpen = false;
      if (next == quality) return;
      quality = next;
      _loadSource(
        position: status.ready ? status.position : resumePosition,
        playing: status.ready ? status.playing : resumePlaying,
      );
    });
    _scheduleControlsHide();
  }

  Future<void> _refreshQualities() async {
    final id = selectedId;
    final request = videoRequest;
    setState(() => refreshingQualities = true);
    try {
      final available = await widget.service.renditions(id);
      if (!mounted || request != videoRequest) return;
      setState(() {
        final before = renditions.source(video.media, quality);
        renditions = available;
        if (quality != null && !renditions.paths.containsKey(quality)) {
          quality = null;
        }
        if (isAndroid && before != renditions.source(video.media, quality)) {
          _loadSource(
            position: status.ready ? status.position : resumePosition,
            playing: status.ready ? status.playing : resumePlaying,
          );
        }
      });
    } catch (error) {
      if (!mounted || request != videoRequest) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('暂时无法刷新清晰度，请稍后重试。')),
      );
    } finally {
      if (mounted && request == videoRequest) {
        setState(() => refreshingQualities = false);
      }
    }
  }

  Future<void> _command(String name, [int? value]) async {
    try {
      await controller.command(name, value);
    } on PlatformException {
      if (mounted && name != 'pause') {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('播放器暂时无法响应，请重试。')),
        );
      }
    } on MissingPluginException {
      // The platform view can be disposed while the route is closing.
    }
  }

  int lastProgressSync = 0;
  void _onStatus(PlaybackStatus next, int currentRevision) {
    if (!mounted || revision != currentRevision || status == next) return;
    final now = DateTime.now().millisecondsSinceEpoch;
    if (next.ready &&
        next.position > 0 &&
        (now - lastProgressSync >= 15000 ||
            (status.playing && !next.playing))) {
      lastProgressSync = now;
      unawaited(widget.service.saveProgress(selectedId, next.position));
    }
    final becameReady = next.ready && !status.ready;
    if (!inForeground && next.playing) unawaited(_command('pause'));
    if (next.playing != status.playing) controlsTimer?.cancel();
    setState(() {
      if (next.playing != status.playing) {
        controlsVisible = !next.playing || qualityMenuOpen;
      }
      if (next.ready && next.position > 0) {
        resumePosition = next.position;
        resumePlaying = next.playing;
      }
      status = next;
    });
    if (becameReady) {
      appliedRate = 100;
      syncRoom();
    }
  }

  void _scheduleControlsHide() {
    controlsTimer?.cancel();
    if (!status.playing ||
        !controlsVisible ||
        qualityMenuOpen ||
        dragPosition != null) return;
    controlsTimer = Timer(const Duration(seconds: 3), () {
      if (mounted) setState(() => controlsVisible = false);
    });
  }

  void _closeQualityMenu() {
    if (!qualityMenuOpen) return;
    setState(() => qualityMenuOpen = false);
    _scheduleControlsHide();
  }

  void _tapPicture() {
    if (!status.playing) return;
    setState(() => controlsVisible = !controlsVisible);
    _scheduleControlsHide();
  }

  void _setFullscreen(bool enabled) {
    if (fullscreen == enabled) return;
    setState(() {
      fullscreen = enabled;
      FocusScope.of(context).unfocus();
      room?.fullscreen = enabled;
      room?.overlays.clear();
      controlsVisible = true;
      qualityMenuOpen = false;
    });
    orientationOverridden = true;
    unawaited(SystemChrome.setPreferredOrientations(
      enabled
          ? const [
              DeviceOrientation.landscapeLeft,
              DeviceOrientation.landscapeRight
            ]
          : const [DeviceOrientation.portraitUp],
    ));
    unawaited(SystemChrome.setEnabledSystemUIMode(
      enabled ? SystemUiMode.immersiveSticky : SystemUiMode.edgeToEdge,
    ));
    _scheduleControlsHide();
  }

  void _retry() => setState(() => _loadSource(
        position: resumePosition,
        playing: resumePlaying,
      ));

  @override
  Widget build(BuildContext context) => PopScope(
        canPop: !fullscreen && !qualityMenuOpen,
        onPopInvokedWithResult: (didPop, _) {
          if (didPop) return;
          if (qualityMenuOpen) {
            _closeQualityMenu();
          } else if (fullscreen) {
            _setFullscreen(false);
          }
        },
        child: Scaffold(
          backgroundColor: fullscreen ? Colors.black : null,
          appBar: fullscreen
              ? null
              : AppBar(
                  titleSpacing: room == null ? null : 0,
                  title: room == null
                      ? const Text('视频')
                      : Text(video.title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 17)),
                  actions: [
                    if (room != null)
                      CinemaActions(room: room!)
                    else
                      TextButton.icon(
                          onPressed:
                              creating || loadingDetails ? null : createRoom,
                          icon: const Icon(Icons.groups_outlined),
                          label: const Text('一起看'))
                  ],
                ),
          body: SafeArea(
            top: false,
            bottom: !fullscreen,
            child: LayoutBuilder(
              builder: (context, constraints) {
                final width = constraints.maxWidth;
                final available = constraints.maxHeight;
                final panelHeight = fullscreen
                    ? available
                    : math.min(width * 9 / 16,
                        available * (room == null ? 0.62 : 0.52));
                return Column(
                  children: [
                    SizedBox(height: panelHeight, child: _buildPanel()),
                    if (!fullscreen && room != null)
                      Expanded(child: CinemaChat(room: room!)),
                    if (!fullscreen && room == null)
                      Expanded(child: _buildWatchBody()),
                  ],
                );
              },
            ),
          ),
        ),
      );

  /// 播放器下方的「详情 / 评论」双栏，可左右滑动切换。
  Widget _buildWatchBody() => Column(
        children: [
          Material(
            color: soraCanvas,
            child: SizedBox(
              height: 44,
              child: TabBar(
                controller: tabs,
                indicatorWeight: 2.6,
                tabs: [
                  const Tab(text: '详情'),
                  Tab(text: commentCount > 0 ? '评论 $commentCount' : '评论'),
                ],
              ),
            ),
          ),
          Expanded(
            child: TabBarView(
              controller: tabs,
              children: [
                _detailsTab(),
                VideoComments(
                  key: ValueKey('comments-$selectedId'),
                  service: widget.service,
                  videoId: selectedId,
                  onNotice: notice,
                  onCount: (count) {
                    if (mounted && count != commentCount) {
                      setState(() => commentCount = count);
                    }
                  },
                ),
              ],
            ),
          ),
        ],
      );

  Widget _detailsTab() => ListView(
        key: ValueKey('details-$selectedId'),
        padding: const EdgeInsets.fromLTRB(18, 16, 18, 26),
        children: [
          Text(video.title,
              style: Theme.of(context)
                  .textTheme
                  .headlineSmall
                  ?.copyWith(fontWeight: FontWeight.w800, height: 1.25)),
          const SizedBox(height: 10),
          Row(
            children: [
              const Icon(Icons.account_circle_outlined,
                  size: 19, color: soraPink),
              const SizedBox(width: 6),
              Expanded(
                child: Text(video.creator,
                    style: const TextStyle(color: soraMuted, fontSize: 13)),
              ),
            ],
          ),
          if (video.description.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Text(video.description,
                  style: const TextStyle(fontSize: 14, height: 1.5)),
            ),
          if (video.openFilm case final film?)
            ExpansionTile(
              tilePadding: EdgeInsets.zero,
              title: const Text('影片来源和许可'),
              children: [
                Align(
                  alignment: Alignment.centerLeft,
                  child: SelectableText([
                    film.credit,
                    film.license,
                    film.source,
                    if (film.licenseUrl != null) film.licenseUrl!,
                  ].join('\n')),
                ),
              ],
            ),
          const SizedBox(height: 14),
          if (RegExp(r'^[a-fA-F0-9-]{36}$').hasMatch(selectedId))
            VideoAssistantPanel(
                key: ValueKey('assistant-$selectedId'),
                service: widget.service,
                videoId: selectedId,
                creatorUid: video.creatorUid,
                onSeek: (ms) {
                  if (status.ready) unawaited(_command('seek', ms));
                },
                onCaptions: (cues, enabled) => setState(() {
                      subtitleCues = cues;
                      captionsEnabled = enabled;
                    })),
          WatchActionBar(
            engagement: engagement,
            busy: liking,
            onLike: _toggleLike,
            onFavorite: _openFavorites,
            onShare: _share,
          ),
          _episodeChoices(),
          _recommendationChoices(),
        ],
      );

  Widget _buildPanel() => ColoredBox(
        color: Colors.black,
        child: Stack(
          fit: StackFit.expand,
          children: [
            GestureDetector(
              key: const ValueKey('player-picture'),
              onTap: isAndroid ? _tapPicture : null,
              behavior: HitTestBehavior.opaque,
              child: _buildPicture(),
            ),
            if (fullscreen && room != null && room!.danmaku)
              CinemaDanmaku(room: room!),
            if (captionsEnabled &&
                subtitleCues.any((c) =>
                    c.startMs <= status.position && status.position < c.endMs))
              Positioned(
                left: 16,
                right: 16,
                bottom: controlsVisible ? 100 : 22,
                child: IgnorePointer(
                    child: Center(
                        child: Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 10, vertical: 5),
                            color: Colors.black87,
                            child: Text(
                                subtitleCues
                                    .where((c) =>
                                        c.startMs <= status.position &&
                                        status.position < c.endMs)
                                    .map((c) => c.text)
                                    .join('\n'),
                                textAlign: TextAlign.center,
                                style: const TextStyle(
                                    color: Colors.white, fontSize: 16))))),
              ),
            if (isAndroid)
              Positioned(
                left: 0,
                right: 0,
                bottom: 0,
                child: IgnorePointer(
                  ignoring: !controlsVisible,
                  child: ExcludeSemantics(
                    excluding: !controlsVisible,
                    child: AnimatedOpacity(
                      opacity: controlsVisible ? 1 : 0,
                      duration: const Duration(milliseconds: 160),
                      child: _buildControls(),
                    ),
                  ),
                ),
              ),
            if (isAndroid && qualityMenuOpen)
              Positioned(
                top: 4,
                right: 46,
                bottom: 48,
                child: Align(
                  alignment: Alignment.bottomRight,
                  child: TapRegion(
                    groupId: qualityRegion,
                    onTapOutside: (_) => _closeQualityMenu(),
                    child: _qualityChoices(),
                  ),
                ),
              ),
          ],
        ),
      );

  Widget _buildControls() {
    final duration = math.max(1, status.duration).toDouble();
    final canSeek =
        status.ready && status.duration > 0 && (room == null || room!.host);
    return DecoratedBox(
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Colors.transparent, Color(0xdd000000)],
        ),
      ),
      child: SizedBox(
        height: 48,
        child: Row(
          children: [
            IconButton(
              color: Colors.white,
              disabledColor: Colors.white38,
              tooltip: status.playing ? '暂停' : '播放',
              onPressed: status.ready ? togglePlay : null,
              icon: Icon(status.playing ? Icons.pause : Icons.play_arrow),
            ),
            Expanded(
              child: Slider(
                value: (dragPosition ?? status.position.toDouble())
                    .clamp(0.0, duration),
                max: duration,
                onChangeStart: canSeek ? (_) => controlsTimer?.cancel() : null,
                onChanged: canSeek
                    ? (value) => setState(() => dragPosition = value)
                    : null,
                onChangeEnd: canSeek
                    ? (value) {
                        if (room == null) {
                          unawaited(_command('seek', value.round()));
                        } else {
                          room!.seek(value.round());
                        }
                        setState(() => dragPosition = null);
                        _scheduleControlsHide();
                      }
                    : null,
              ),
            ),
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 86),
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  '${_time(dragPosition?.round() ?? status.position)} / ${_time(status.duration)}',
                  style: const TextStyle(fontSize: 11, color: Colors.white),
                ),
              ),
            ),
            if (fullscreen && room != null)
              IconButton(
                  tooltip: room!.danmaku ? '关闭弹幕' : '开启弹幕',
                  onPressed: () => setState(() {
                        room!.danmaku = !room!.danmaku;
                        room!.overlays.clear();
                      }),
                  icon: Icon(
                      room!.danmaku ? Icons.subtitles : Icons.subtitles_off,
                      color: Colors.white)),
            if (fullscreen && room?.host == true)
              PopupMenuButton<double>(
                  tooltip: '倍速',
                  onSelected: (speed) =>
                      room!.seek(status.position, speed: speed),
                  itemBuilder: (_) => [
                        for (final v in [0.5, 0.75, 1.0, 1.25, 1.5, 2.0])
                          PopupMenuItem(value: v, child: Text('${v}x'))
                      ],
                  child: Padding(
                      padding: const EdgeInsets.all(8),
                      child: Text('${room!.rate}x',
                          style: const TextStyle(color: Colors.white)))),
            TapRegion(
              groupId: qualityRegion,
              child: Tooltip(
                message: '清晰度',
                child: TextButton(
                  style: TextButton.styleFrom(
                    foregroundColor: Colors.white,
                    disabledForegroundColor: Colors.white38,
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    minimumSize: const Size(48, 48),
                  ),
                  onPressed: loadingDetails || loadError != null
                      ? null
                      : () {
                          setState(() => qualityMenuOpen = !qualityMenuOpen);
                          _scheduleControlsHide();
                        },
                  child: Text(quality == null ? '自动' : '${quality}p'),
                ),
              ),
            ),
            IconButton(
              color: Colors.white,
              tooltip: fullscreen ? '退出全屏' : '全屏',
              onPressed: () => _setFullscreen(!fullscreen),
              icon: Icon(fullscreen ? Icons.fullscreen_exit : Icons.fullscreen),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildPicture() {
    if (loadingDetails) return const Center(child: CircularProgressIndicator());
    if (loadError != null) {
      return _statusMessage('暂时无法加载视频。', () => _openVideo(selectedId));
    }
    if (!isAndroid) {
      return VideoPoster(video: video, service: widget.service);
    }
    if (preparingSource) {
      return const Center(child: CircularProgressIndicator());
    }
    final error = sourceError;
    if (error != null) {
      final message = error is ApiException && error.statusCode == 403
          ? '该视频需要登录或选择可用的清晰度。'
          : '暂时无法播放该视频。';
      return _statusMessage(message, _retry);
    }
    final activeSource = source;
    if (activeSource == null) return _statusMessage('当前视频暂无可播放文件。');
    final currentRevision = revision;
    return Stack(
      fit: StackFit.expand,
      children: [
        AndroidVideoSurface(
          key: ValueKey(currentRevision),
          source: activeSource,
          position: resumePosition,
          playing: resumePlaying && inForeground,
          controller: controller,
          onStatus: (next) => _onStatus(next, currentRevision),
        ),
        if (!status.hasFrame || status.failed) ...[
          if (video.poster != null)
            VideoPoster(
                video: video,
                service: widget.service,
                fit: fullscreen ? BoxFit.contain : BoxFit.cover),
          if (status.failed)
            _statusMessage('播放中断，请重试。', _retry)
          else if (!status.ready)
            const Center(child: CircularProgressIndicator()),
        ],
      ],
    );
  }

  Widget _qualityChoices() {
    final choices = [null, ...renditions.heights];
    return Material(
      color: const Color(0xee222127),
      borderRadius: BorderRadius.circular(12),
      clipBehavior: Clip.antiAlias,
      child: SizedBox(
        width: 128,
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.symmetric(vertical: 4),
          children: [
            for (final choice in choices)
              InkWell(
                onTap: () => _selectQuality(choice),
                child: Padding(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          choice == null ? '自动' : '${choice}p',
                          style: const TextStyle(color: Colors.white),
                        ),
                      ),
                      if (choice == quality)
                        const Icon(Icons.check_rounded,
                            size: 17, color: Colors.white),
                    ],
                  ),
                ),
              ),
            if (renditions.processing)
              TextButton(
                style: TextButton.styleFrom(foregroundColor: Colors.white),
                onPressed: refreshingQualities ? null : _refreshQualities,
                child: Text(refreshingQualities ? '正在刷新' : '转码中 · 刷新'),
              ),
          ],
        ),
      ),
    );
  }

  Widget _episodeChoices() => FutureBuilder<List<VideoEpisode>>(
        future: episodes,
        builder: (context, snapshot) {
          final entries = snapshot.data ?? [];
          if (entries.length < 2) return const SizedBox.shrink();
          return Padding(
            padding: const EdgeInsets.only(top: 16),
            child: Wrap(
              spacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                const Text('选集'),
                for (final episode in entries)
                  ChoiceChip(
                    label: Text('第 ${episode.number} 集'),
                    tooltip: episode.title,
                    selected: selectedId == episode.id,
                    onSelected: (_) {
                      if (selectedId != episode.id) {
                        unawaited(_openVideo(episode.id));
                      }
                    },
                  ),
              ],
            ),
          );
        },
      );

  Widget _recommendationChoices() => FutureBuilder<List<VideoSummary>>(
        future: recommendations,
        builder: (context, snapshot) {
          final entries = snapshot.data ?? const <VideoSummary>[];
          if (snapshot.connectionState != ConnectionState.done ||
              entries.isEmpty) {
            return const SizedBox.shrink();
          }
          final shown = entries.take(30).toList(growable: false);
          return Padding(
            padding: const EdgeInsets.only(top: 22),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Text('相关推荐',
                        style: Theme.of(context)
                            .textTheme
                            .titleMedium
                            ?.copyWith(fontWeight: FontWeight.w800)),
                    const SizedBox(width: 8),
                    Text('${shown.length} 条',
                        style: const TextStyle(fontSize: 12, color: soraMuted)),
                  ],
                ),
                const SizedBox(height: 10),
                for (final entry in shown)
                  VideoTile(
                    video: entry,
                    service: widget.service,
                    onTap: () => Navigator.of(context).pushReplacement(
                      MaterialPageRoute<void>(
                        builder: (context) =>
                            PlayerScreen(video: entry, service: widget.service),
                      ),
                    ),
                  ),
              ],
            ),
          );
        },
      );

  Widget _statusMessage(String message, [VoidCallback? retry]) => Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(message, style: const TextStyle(color: Colors.white)),
            if (retry != null)
              TextButton(onPressed: retry, child: const Text('重试')),
          ],
        ),
      );

  String _time(int milliseconds) {
    final seconds = milliseconds ~/ 1000;
    final minutes = seconds ~/ 60;
    return '$minutes:${(seconds % 60).toString().padLeft(2, '0')}';
  }
}
