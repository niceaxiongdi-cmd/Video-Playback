import 'package:flutter/material.dart';

import '../../core/app_theme.dart';

class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context) => Scaffold(
        body: DecoratedBox(
          decoration: const BoxDecoration(gradient: soraGradient),
          child: Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.play_circle_filled_rounded,
                    size: 84, color: Theme.of(context).colorScheme.primary),
                const SizedBox(height: 12),
                Text('SoraPlay',
                    style: Theme.of(context).textTheme.headlineLarge),
                const SizedBox(height: 26),
                const SizedBox(width: 108, child: LinearProgressIndicator()),
              ],
            ),
          ),
        ),
      );
}
