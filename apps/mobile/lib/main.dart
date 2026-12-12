import 'package:flutter/material.dart';

import 'core/api_client.dart';
import 'core/app_theme.dart';
import 'features/splash/splash_screen.dart';
import 'providers/session_controller.dart';
import 'router/app_shell.dart';
import 'services/soraplay_service.dart';

void main() => runApp(const SoraPlayApp());

class SoraPlayApp extends StatefulWidget {
  const SoraPlayApp({super.key, this.service});

  final SoraPlayService? service;

  @override
  State<SoraPlayApp> createState() => _SoraPlayAppState();
}

class _SoraPlayAppState extends State<SoraPlayApp> {
  late final SoraPlayService service;
  late final SessionController session;
  late final Future<bool> connection;

  @override
  void initState() {
    super.initState();
    service = widget.service ?? SoraPlayService(ApiClient.fromEnvironment());
    session = SessionController(service);
    connection = service.checkConnection();
  }

  @override
  void dispose() {
    session.dispose();
    if (widget.service == null) service.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'SoraPlay',
        debugShowCheckedModeBanner: false,
        theme: soraPlayTheme,
        home: FutureBuilder<bool>(
          future: connection,
          builder: (context, snapshot) =>
              snapshot.connectionState == ConnectionState.done
                  ? AppShell(service: service, session: session)
                  : const SplashScreen(),
        ),
      );
}
