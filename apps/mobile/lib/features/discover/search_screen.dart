import 'package:flutter/material.dart';
import '../../common/video_tile.dart';
import '../../core/app_theme.dart';
import '../../models/video_summary.dart';
import '../../providers/session_controller.dart';
import '../../services/soraplay_service.dart';
import '../auth/account_sign_in.dart';
import '../player/player_screen.dart';

class SearchScreen extends StatefulWidget {
  const SearchScreen({super.key, required this.service, required this.session});
  final SoraPlayService service;
  final SessionController session;
  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> {
  static const tabs = ['综合', '番剧', '直播', '用户', '影视', '图文'];
  final input = TextEditingController();
  final filters = <String, String>{};
  final scroll = ScrollController();
  late final categories = widget.service.categories();
  String tab = '综合', query = '';
  int page = 1;
  bool expanded = false;
  bool get users => tab == '用户';
  bool get videos => tab != '直播' && tab != '图文' && !users;
  Future<({List<SearchUser> items, int total})>? people;
  Future<({List<VideoSummary> items, int total})>? results;
  Future<({SearchUser user, List<VideoSummary> videos})?>? exact;

  @override
  void dispose() {
    input.dispose();
    scroll.dispose();
    super.dispose();
  }

  void run({int next = 1}) {
    FocusScope.of(context).unfocus();
    if (scroll.hasClients) scroll.jumpTo(0);
    setState(() {
      query = input.text.trim();
      page = next;
      people = users && query.isNotEmpty
          ? widget.service.searchUsers(query, filters['match'] ?? '', page)
          : null;
      results = videos
          ? widget.service.searchCatalog(
              query, {...filters, if (tab != '综合') 'tag': tab}, page)
          : null;
      exact = tab == '综合' && page == 1 && query.isNotEmpty
          ? widget.service.exactUser(query)
          : null;
    });
  }

  void select(String value) {
    if (tab == value && query == input.text.trim()) return;
    if (!videos || value == '用户') filters.clear();
    tab = value;
    expanded = false;
    run();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          titleSpacing: 0,
          title: TextField(
            controller: input,
            autofocus: true,
            textInputAction: TextInputAction.search,
            maxLength: 160,
            onSubmitted: (_) => run(),
            decoration: InputDecoration(
                counterText: '',
                hintText: '搜索视频、昵称或 UID',
                isDense: true,
                hintStyle: const TextStyle(fontSize: 14, color: soraMuted),
                suffixIcon: ValueListenableBuilder(
                    valueListenable: input,
                    builder: (_, value, child) => value.text.isEmpty
                        ? const SizedBox.shrink()
                        : IconButton(
                            tooltip: '清除搜索词',
                            icon: const Icon(Icons.close, size: 18),
                            onPressed: () {
                              input.clear();
                              run();
                            }))),
          ),
          actions: [
            TextButton(onPressed: () => run(), child: const Text('搜索'))
          ]),
      body: SafeArea(
          child: Column(children: [
        Row(children: [
          Expanded(
              child: LayoutBuilder(
                  builder: (context, box) => SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(children: [
                        for (final label in tabs)
                          SizedBox(
                              width: (box.maxWidth / 6)
                                  .clamp(46.0, double.infinity),
                              height: 46,
                              child: Semantics(
                                  selected: label == tab,
                                  child: InkWell(
                                      onTap: () => select(label),
                                      child: Column(
                                          mainAxisAlignment:
                                              MainAxisAlignment.end,
                                          children: [
                                            Text(label,
                                                style: TextStyle(
                                                    fontWeight: label == tab
                                                        ? FontWeight.w800
                                                        : FontWeight.w500,
                                                    color: label == tab
                                                        ? soraPink
                                                        : soraInk)),
                                            const SizedBox(height: 9),
                                            Container(
                                                width: 24,
                                                height: 3,
                                                decoration: BoxDecoration(
                                                    color: label == tab
                                                        ? soraPink
                                                        : Colors.transparent,
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                            3)))
                                          ]))))
                      ])))),
          if (users || videos)
            TextButton.icon(
                style: TextButton.styleFrom(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    foregroundColor:
                        expanded || filters.isNotEmpty ? soraPink : soraMuted),
                onPressed: () {
                  FocusScope.of(context).unfocus();
                  setState(() => expanded = !expanded);
                  if (scroll.hasClients) scroll.jumpTo(0);
                },
                icon: Icon(expanded ? Icons.expand_less : Icons.tune, size: 17),
                label: const Text('筛选')),
        ]),
        const Divider(height: 1, color: soraLine),
        Expanded(
            child: ListView(
                controller: scroll,
                keyboardDismissBehavior:
                    ScrollViewKeyboardDismissBehavior.onDrag,
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
                children: [
              if (expanded) _filters(),
              if (!videos && !users) _empty('没有找到匹配的$tab'),
              if (users && people == null) _empty('输入昵称或 UID 搜索用户'),
              if (people != null)
                _load(
                    people!,
                    (data) => Column(children: [
                          _heading('用户', data.total),
                          if (data.items.isEmpty) _empty('没有找到匹配的用户'),
                          for (final u in data.items) _person(u),
                          _pager(data.total, 6),
                        ])),
              if (exact != null)
                _load(
                    exact!,
                    (data) => data == null
                        ? const SizedBox.shrink()
                        : Column(children: [
                            _person(data.user),
                            for (final video in data.videos) _video(video)
                          ])),
              if (videos && results == null) _empty('输入关键词搜索视频或用户'),
              if (results != null)
                _load(
                    results!,
                    (data) => Column(children: [
                          _heading(tab == '综合' ? '视频' : tab, data.total),
                          if (data.items.isEmpty)
                            _empty(tab == '综合' ? '没有找到匹配的视频' : '没有找到匹配的$tab'),
                          if (tab == '综合' && query.isNotEmpty)
                            TextButton.icon(
                                onPressed: () => select('用户'),
                                icon: const Icon(Icons.person_search_outlined),
                                label: const Text('查找相关用户')),
                          for (final video in data.items) _video(video),
                          _pager(data.total, 12)
                        ]))
            ]))
      ])));

  Widget _heading(String label, int count) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Align(
          alignment: Alignment.centerLeft,
          child: Text('$label（$count）',
              style:
                  const TextStyle(fontSize: 18, fontWeight: FontWeight.w800))));
  Widget _empty(String label) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 32),
      child:
          Center(child: Text(label, style: const TextStyle(color: soraMuted))));
  Widget _load<T>(Future<T> future, Widget Function(T) render) =>
      FutureBuilder<T>(
          future: future,
          builder: (context, s) {
            if (s.connectionState != ConnectionState.done) {
              return const LinearProgressIndicator();
            }
            if (s.hasError) {
              return TextButton(
                  onPressed: () => run(next: page),
                  child: const Text('加载失败，点击重试'));
            }
            return render(s.data as T);
          });
  Widget _video(VideoSummary video) => VideoTile(
      video: video,
      service: widget.service,
      onTap: () => Navigator.push(
          context,
          MaterialPageRoute(
              builder: (_) =>
                  PlayerScreen(video: video, service: widget.service))));
  Widget _pager(int total, int size) => total <= size
      ? const SizedBox.shrink()
      : Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          TextButton(
              onPressed: page > 1 ? () => run(next: page - 1) : null,
              child: const Text('上一页')),
          Text('$page / ${(total / size).ceil()}'),
          TextButton(
              onPressed: page * size < total ? () => run(next: page + 1) : null,
              child: const Text('下一页'))
        ]);

  Widget _filters() {
    final year = DateTime.now().toUtc().add(const Duration(hours: 8)).year;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      if (users)
        _options(
            '匹配方式', 'match', {'': '昵称与 UID', 'name': '仅昵称', 'uid': '仅 UID'}),
      if (videos) ...[
        _options('年份', 'year', {
          '': '全部年份',
          for (int i = 0; i < 10; i++) '${year - i}': '${year - i}'
        }),
        FutureBuilder(
            future: categories,
            builder: (context, s) => _options('视频分区', 'category', {
                  '': '全部分区',
                  for (final c in s.data ?? [])
                    c.slug: const {
                          'animation': '动漫',
                          'technology': '科技·科普'
                        }[c.slug] ??
                        c.label
                })),
        _options('排序方向', 'direction', {'desc': '从高到低', 'asc': '从低到高'}),
        _options('排序依据', 'sort',
            {'likes': '点赞数', 'clicks': '点击数', 'published': '发布时间'},
            fallback: 'published'),
      ],
      Row(mainAxisAlignment: MainAxisAlignment.end, children: [
        TextButton(
            onPressed: () {
              filters.clear();
              run();
            },
            child: const Text('重置')),
        TextButton(
            onPressed: () => setState(() => expanded = false),
            child: const Text('收起'))
      ]),
      const Divider(color: soraLine)
    ]);
  }

  Widget _options(String title, String key, Map<String, String> options,
      {String? fallback}) {
    final initial = fallback ?? options.keys.first;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(title, style: const TextStyle(fontWeight: FontWeight.bold)),
      _FilterStrip(key: ValueKey(key), children: [
        for (final e in options.entries)
          ChoiceChip(
              label: Text(e.value),
              showCheckmark: false,
              visualDensity: VisualDensity.compact,
              selected: (filters[key] ?? initial) == e.key,
              onSelected: (_) {
                if (e.key == initial) {
                  filters.remove(key);
                } else {
                  filters[key] = e.key;
                }
                run();
              })
      ])
    ]);
  }

  final busy = <String>{};
  Future<void> _follow(SearchUser user) async {
    if (widget.session.value == null) {
      await Navigator.push(
          context,
          MaterialPageRoute(
              builder: (_) => Scaffold(
                  appBar: AppBar(title: const Text('登录')),
                  body: ValueListenableBuilder(
                      valueListenable: widget.session,
                      builder: (context, account, _) {
                        if (account != null) {
                          WidgetsBinding.instance.addPostFrameCallback((_) {
                            if (context.mounted &&
                                ModalRoute.of(context)?.isCurrent == true) {
                              Navigator.pop(context);
                            }
                          });
                          return Center(
                              child: TextButton(
                                  onPressed: () => Navigator.pop(context),
                                  child: const Text('返回搜索')));
                        }
                        return AccountSignIn(
                            session: widget.session, service: widget.service);
                      }))));
      if (mounted) run(next: page);
      return;
    }
    setState(() => busy.add(user.uid));
    try {
      await widget.service.followUser(user.uid, !user.followed);
      if (mounted) run(next: page);
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => busy.remove(user.uid));
    }
  }

  Widget _person(SearchUser u) {
    final avatar = u.avatar;
    return Card(
        color: Colors.white,
        elevation: 0,
        margin: const EdgeInsets.only(bottom: 10),
        child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(children: [
              CircleAvatar(
                  backgroundColor: soraBlush,
                  foregroundColor: soraPink,
                  foregroundImage: avatar == null || avatar.isEmpty
                      ? null
                      : NetworkImage(widget.service.assetUrl(avatar)),
                  child:
                      Text(u.name.characters.take(1).toString().toUpperCase())),
              const SizedBox(width: 10),
              Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                    Text(u.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                            fontWeight: FontWeight.bold, fontSize: 16)),
                    Text('UID ${u.uid} · ${u.followers} 粉丝',
                        style: const TextStyle(fontSize: 12, color: soraMuted)),
                    if (u.bio.isNotEmpty)
                      Text(u.bio,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style:
                              const TextStyle(fontSize: 12, color: soraMuted))
                  ])),
              OutlinedButton(
                  style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 10)),
                  onPressed: busy.contains(u.uid) ? null : () => _follow(u),
                  child: Text(u.followed ? '已关注' : '+ 关注'))
            ])));
  }
}

class _FilterStrip extends StatefulWidget {
  const _FilterStrip({super.key, required this.children});
  final List<Widget> children;
  @override
  State<_FilterStrip> createState() => _FilterStripState();
}

class _FilterStripState extends State<_FilterStrip> {
  final controller = ScrollController();
  bool fade = false;
  void update() {
    if (mounted && controller.hasClients) {
      final more = controller.position.extentAfter > 1;
      if (fade != more) setState(() => fade = more);
    }
  }

  @override
  void initState() {
    super.initState();
    controller.addListener(update);
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      NotificationListener<ScrollMetricsNotification>(
          onNotification: (_) {
            WidgetsBinding.instance.addPostFrameCallback((_) => update());
            return false;
          },
          child: ShaderMask(
              blendMode: BlendMode.dstIn,
              shaderCallback: (rect) => LinearGradient(colors: [
                    Colors.black,
                    fade ? Colors.transparent : Colors.black
                  ], stops: const [
                    0.89,
                    1
                  ]).createShader(rect),
              child: SingleChildScrollView(
                  controller: controller,
                  scrollDirection: Axis.horizontal,
                  child: Row(children: [
                    for (final option in widget.children)
                      Padding(
                          padding: const EdgeInsets.only(right: 6),
                          child: option)
                  ]))));
}
