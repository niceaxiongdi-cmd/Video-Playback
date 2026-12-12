import 'package:flutter/material.dart';

import '../core/app_theme.dart';
import '../features/discover/discover_screen.dart';
import '../features/discover/search_screen.dart';
import '../features/home/home_screen.dart';
import '../features/messages/messages_screen.dart';
import '../features/profile/profile_screen.dart';
import '../features/upload/upload_screen.dart';
import '../providers/session_controller.dart';
import '../providers/inbox_controller.dart';
import '../services/soraplay_service.dart';

class AppShell extends StatefulWidget {
  const AppShell({super.key, required this.service, required this.session});

  final SoraPlayService service;
  final SessionController session;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  int selected = 0;
  final visited = {0};
  late final inbox = InboxController(widget.service, widget.session);

  @override
  void dispose() {
    inbox.dispose();
    super.dispose();
  }

  Widget _messageIcon(Icon icon) => ValueListenableBuilder<int>(
        valueListenable: inbox.unread,
        child: icon,
        builder: (context, count, child) => Badge(
          isLabelVisible: count > 0,
          backgroundColor: const Color(0xffd62042),
          textColor: Colors.white,
          label: Text(count > 99 ? '99+' : '$count'),
          child: child,
        ),
      );

  void _openSearch() => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) =>
            SearchScreen(service: widget.service, session: widget.session),
      ));

  void _select(int index) => setState(() {
        selected = index;
        visited.add(index);
      });

  @override
  Widget build(BuildContext context) {
    const titles = ['SoraPlay', '发现', '视频投稿', '消息中心', '个人中心'];
    final pages = [
      HomeScreen(
          service: widget.service,
          openSearch: _openSearch,
          openDiscover: () => _select(1)),
      DiscoverScreen(service: widget.service, openSearch: _openSearch),
      UploadScreen(
        service: widget.service,
        session: widget.session,
        openProfile: () => _select(4),
      ),
      MessagesScreen(
        inbox: inbox,
        service: widget.service,
        session: widget.session,
        openProfile: () => _select(4),
      ),
      ProfileScreen(session: widget.session, service: widget.service),
    ];
    return Scaffold(
      appBar: AppBar(
        title: selected == 0
            ? const Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  CircleAvatar(
                    radius: 16,
                    backgroundColor: soraPink,
                    foregroundColor: Colors.white,
                    child: Icon(Icons.play_arrow_rounded, size: 23),
                  ),
                  SizedBox(width: 9),
                  Text('SoraPlay'),
                ],
              )
            : Text(titles[selected]),
        actions: [
          if (selected == 0) ...[
            IconButton(
              tooltip: '查看消息',
              onPressed: () => _select(3),
              icon: _messageIcon(const Icon(Icons.notifications_outlined)),
            ),
          ],
        ],
      ),
      body: SafeArea(
        top: false,
        bottom: false,
        child: IndexedStack(
          index: selected,
          children: [
            for (var i = 0; i < pages.length; i++)
              visited.contains(i) ? pages[i] : const SizedBox.shrink(),
          ],
        ),
      ),
      bottomNavigationBar: DecoratedBox(
        decoration: const BoxDecoration(
          border: Border(top: BorderSide(color: soraLine)),
        ),
        child: NavigationBar(
          selectedIndex: selected,
          onDestinationSelected: _select,
          destinations: [
            const NavigationDestination(
                icon: Icon(Icons.home_outlined),
                selectedIcon: Icon(Icons.home_rounded, color: soraPink),
                label: '首页'),
            const NavigationDestination(
                icon: Icon(Icons.explore_outlined),
                selectedIcon: Icon(Icons.explore_rounded, color: soraPink),
                label: '发现'),
            const NavigationDestination(
                icon: Icon(Icons.add_circle_outline, color: soraPink),
                selectedIcon: Icon(Icons.add_circle_rounded, color: soraPink),
                label: '上传'),
            NavigationDestination(
                icon: _messageIcon(const Icon(Icons.chat_bubble_outline)),
                selectedIcon: _messageIcon(
                    const Icon(Icons.chat_bubble_rounded, color: soraPink)),
                label: '消息'),
            const NavigationDestination(
                icon: Icon(Icons.person_outline),
                selectedIcon: Icon(Icons.person_rounded, color: soraPink),
                label: '我的'),
          ],
        ),
      ),
    );
  }
}
