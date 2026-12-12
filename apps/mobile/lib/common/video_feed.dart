import 'package:flutter/material.dart';

import '../core/api_client.dart';
import '../core/app_theme.dart';
import '../features/player/player_screen.dart';
import '../models/video_summary.dart';
import '../services/soraplay_service.dart';
import 'page_status.dart';
import 'video_poster.dart';
import 'video_tile.dart';

class VideoFeed extends StatefulWidget {
  const VideoFeed({
    super.key,
    required this.service,
    this.openDiscover,
  });

  final SoraPlayService service;
  final VoidCallback? openDiscover;

  @override
  State<VideoFeed> createState() => _VideoFeedState();
}

class _VideoFeedState extends State<VideoFeed> {
  final search = TextEditingController();
  late Future<List<VideoSummary>> videos;
  late Future<List<({String slug, String label})>> categories;
  String? category;
  String keyword = '';
  String sort = 'published';
  int page = 1;
  int total = 0;
  int request = 0;
  bool loadingMore = false;
  Future<void>? refreshing;
  final more = <VideoSummary>[];

  bool get discover => widget.openDiscover == null;

  @override
  void initState() {
    super.initState();
    categories = _categories();
    videos = _firstPage();
  }

  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  Future<T> _feedRequest<T>(Future<T> request) => request.timeout(
        const Duration(seconds: 12),
        onTimeout: () => throw const ApiException('视频列表加载超时，请重试。'),
      );

  Future<List<({String slug, String label})>> _categories() =>
      _feedRequest(widget.service.categories())
          .catchError((Object _) => <({String slug, String label})>[]);

  Future<List<VideoSummary>> _firstPage() async {
    final current = ++request;
    if (!discover) {
      final lists = await Future.wait([
        _feedRequest(widget.service.videos()),
        _feedRequest(widget.service.openFilms())
            .catchError((Object _) => <VideoSummary>[]),
      ], eagerError: true);
      return [...lists[0], ...lists[1]];
    }
    final result = await _feedRequest(widget.service.searchVideos(
      keyword: keyword,
      category: category,
      sort: sort,
    ));
    if (mounted && current == request) total = result.total;
    return result.items;
  }

  Future<void> _load() async {
    final next = _firstPage();
    setState(() {
      videos = next;
      page = 1;
      total = 0;
      loadingMore = false;
      more.clear();
    });
    try {
      await next;
    } catch (_) {
      // The feed displays the failed request and offers a retry.
    }
  }

  Future<void> _refresh() {
    final inFlight = refreshing;
    if (inFlight != null) return inFlight;
    final refresh = _load().whenComplete(() {
      if (mounted) setState(() => refreshing = null);
    });
    setState(() {
      refreshing = refresh;
      categories = _categories();
    });
    return refresh;
  }

  Future<void> _loadMore() async {
    final current = request;
    setState(() => loadingMore = true);
    try {
      final next = await _feedRequest(widget.service.searchVideos(
        keyword: keyword,
        category: category,
        sort: sort,
        page: page + 1,
      ));
      if (!mounted || current != request) return;
      setState(() {
        page++;
        total = next.total;
        more.addAll(next.items);
      });
    } catch (error) {
      if (!mounted || current != request) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(error.toString())));
    } finally {
      if (mounted && current == request) {
        setState(() => loadingMore = false);
      }
    }
  }

  void _submitSearch(String value) {
    FocusScope.of(context).unfocus();
    keyword = value.trim();
    _load();
  }

  void _openVideo(VideoSummary video) =>
      Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (context) =>
            PlayerScreen(video: video, service: widget.service),
      ));

  @override
  Widget build(BuildContext context) => Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 980),
          child: RefreshIndicator(
            onRefresh: _refresh,
            child: CustomScrollView(
              keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
              physics: const AlwaysScrollableScrollPhysics(),
              slivers: [
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(18, 6, 18, 12),
                  sliver: SliverToBoxAdapter(
                    child: discover
                        ? _searchField()
                        : _HomeSearch(onTap: widget.openDiscover!),
                  ),
                ),
                if (!discover)
                  SliverPadding(
                    padding: const EdgeInsets.fromLTRB(18, 0, 18, 14),
                    sliver: SliverToBoxAdapter(
                      child: _HomeHero(onTap: widget.openDiscover!),
                    ),
                  ),
                SliverToBoxAdapter(child: _categoryChips()),
                FutureBuilder<List<VideoSummary>>(
                  future: videos,
                  builder: (context, snapshot) => _results(snapshot),
                ),
              ],
            ),
          ),
        ),
      );

  Widget _searchField() => ValueListenableBuilder(
        valueListenable: search,
        builder: (context, value, _) => TextField(
          controller: search,
          decoration: InputDecoration(
            prefixIcon: IconButton(
              tooltip: '搜索',
              onPressed: () => _submitSearch(search.text),
              icon: const Icon(Icons.search_rounded),
            ),
            suffixIcon: value.text.isEmpty
                ? null
                : IconButton(
                    tooltip: '清除搜索词',
                    onPressed: () {
                      search.clear();
                      _submitSearch('');
                    },
                    icon: const Icon(Icons.close_rounded),
                  ),
            hintText: '搜索视频、作者或分区',
          ),
          textInputAction: TextInputAction.search,
          onSubmitted: _submitSearch,
        ),
      );

  Widget _categoryChips() => FutureBuilder<List<({String slug, String label})>>(
        future: categories,
        builder: (context, snapshot) {
          final choices = snapshot.data ?? [];
          if (choices.isEmpty) return const SizedBox.shrink();
          return SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 18),
            child: Row(
              children: [
                for (final option in [
                  (slug: null, label: discover ? '全部' : '推荐'),
                  ...choices,
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text(option.label),
                      selected: category == option.slug,
                      onSelected: (_) {
                        if (category == option.slug) return;
                        setState(() => category = option.slug);
                        if (discover) _load();
                      },
                    ),
                  ),
              ],
            ),
          );
        },
      );

  Widget _results(AsyncSnapshot<List<VideoSummary>> snapshot) {
    final waiting = snapshot.connectionState != ConnectionState.done;
    final items = (discover
            ? [...?snapshot.data, ...more]
            : (snapshot.data ?? []).where(
                (video) => category == null || video.category == category))
        .toList();

    return SliverPadding(
      padding: const EdgeInsets.fromLTRB(18, 12, 18, 24),
      sliver: SliverMainAxisGroup(
        slivers: [
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      !discover
                          ? '热门推荐'
                          : keyword.isNotEmpty
                              ? '搜索结果'
                              : '最新发布',
                      style: Theme.of(context).textTheme.titleLarge?.copyWith(
                            fontWeight: FontWeight.w800,
                          ),
                    ),
                  ),
                  if (discover)
                    PopupMenuButton<String>(
                      tooltip: '排序',
                      onSelected: (value) {
                        if (value == sort) return;
                        setState(() => sort = value);
                        _load();
                      },
                      itemBuilder: (context) => const [
                        PopupMenuItem(value: 'published', child: Text('最新发布')),
                        PopupMenuItem(value: 'clicks', child: Text('播放最多')),
                        PopupMenuItem(value: 'likes', child: Text('点赞最多')),
                      ],
                      child: Row(
                        children: [
                          const Icon(Icons.sort_rounded, size: 18),
                          const SizedBox(width: 5),
                          Text(switch (sort) {
                            'clicks' => '播放最多',
                            'likes' => '点赞最多',
                            _ => '最新',
                          }),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ),
          if (waiting && (refreshing == null || !snapshot.hasData))
            SliverToBoxAdapter(
              child: refreshing == null
                  ? const LinearProgressIndicator()
                  : const SizedBox.shrink(),
            )
          else if (snapshot.hasError)
            SliverToBoxAdapter(
              child: PageStatus(
                icon: Icons.cloud_off_outlined,
                title: '视频暂未加载',
                detail: snapshot.error.toString(),
                action: OutlinedButton(
                    onPressed: _refresh, child: const Text('重试')),
              ),
            )
          else if (items.isEmpty)
            SliverToBoxAdapter(
              child: PageStatus(
                icon: Icons.video_library_outlined,
                title: keyword.isEmpty ? '暂无视频' : '没有找到匹配的视频',
                detail: keyword.isEmpty ? null : '试试其他关键词或分区。',
              ),
            )
          else if (discover)
            SliverList.builder(
              itemCount: items.length,
              itemBuilder: (context, index) => VideoTile(
                video: items[index],
                service: widget.service,
                onTap: () => _openVideo(items[index]),
              ),
            )
          else
            SliverLayoutBuilder(
              builder: (context, constraints) => SliverGrid.builder(
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: constraints.crossAxisExtent >= 680 ? 3 : 2,
                  mainAxisSpacing: 12,
                  crossAxisSpacing: 12,
                  mainAxisExtent: (constraints.crossAxisExtent -
                              (constraints.crossAxisExtent >= 680 ? 24 : 12)) /
                          (constraints.crossAxisExtent >= 680 ? 3 : 2) *
                          9 /
                          16 +
                      70 * MediaQuery.textScalerOf(context).scale(1),
                ),
                itemCount: items.length,
                itemBuilder: (context, index) => _VideoCard(
                  video: items[index],
                  service: widget.service,
                  onTap: () => _openVideo(items[index]),
                ),
              ),
            ),
          if (discover &&
              !waiting &&
              !snapshot.hasError &&
              items.length < total)
            SliverToBoxAdapter(
              child: Center(
                child: TextButton(
                  onPressed: loadingMore ? null : _loadMore,
                  child: Text(loadingMore ? '正在加载' : '加载更多'),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _HomeSearch extends StatelessWidget {
  const _HomeSearch({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: soraLine),
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: onTap,
          child: const Padding(
            padding: EdgeInsets.symmetric(horizontal: 14, vertical: 13),
            child: Row(
              children: [
                Icon(Icons.search_rounded, color: soraPink, size: 22),
                SizedBox(width: 10),
                Flexible(
                  child: Text('搜索视频、作者或分区', style: TextStyle(color: soraMuted)),
                ),
              ],
            ),
          ),
        ),
      );
}

class _HomeHero extends StatelessWidget {
  const _HomeHero({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => ClipRRect(
        borderRadius: BorderRadius.circular(22),
        child: Stack(
          children: [
            Positioned.fill(
              child: Image.asset(
                'assets/sora-hero.webp',
                fit: BoxFit.cover,
                alignment: Alignment.centerRight,
              ),
            ),
            const Positioned.fill(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    colors: [
                      Color(0xf52b2249),
                      Color(0xbd382748),
                      Colors.transparent
                    ],
                    stops: [0, .38, .83],
                  ),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 38, 20, 24),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    '春日放映',
                    style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                          color: Colors.white,
                          fontWeight: FontWeight.w900,
                        ),
                  ),
                  const SizedBox(height: 10),
                  FilledButton.tonalIcon(
                    style: FilledButton.styleFrom(
                      foregroundColor: soraInk,
                      backgroundColor: Colors.white,
                    ),
                    onPressed: onTap,
                    label: const Text('探索分区'),
                    icon: const Icon(Icons.explore_outlined, size: 17),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
}

class _VideoCard extends StatelessWidget {
  const _VideoCard({
    required this.video,
    required this.service,
    required this.onTap,
  });

  final VideoSummary video;
  final SoraPlayService service;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Material(
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: soraLine),
        ),
        color: Colors.white,
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              VideoPoster(video: video, service: service),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(10, 7, 10, 7),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: Text(
                          video.title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                              fontSize: 14, fontWeight: FontWeight.w700),
                        ),
                      ),
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              video.creator,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                  color: soraMuted, fontSize: 11),
                            ),
                          ),
                          if (video.openFilm != null)
                            const Padding(
                              padding: EdgeInsets.only(left: 4),
                              child: Text('开放影片',
                                  style:
                                      TextStyle(color: soraPink, fontSize: 10)),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      );
}
