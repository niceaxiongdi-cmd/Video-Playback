import 'package:flutter/material.dart';

import '../core/app_theme.dart';

class PageStatus extends StatelessWidget {
  const PageStatus({
    super.key,
    required this.icon,
    required this.title,
    this.detail,
    this.action,
  });

  final IconData icon;
  final String title;
  final String? detail;
  final Widget? action;

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 28),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              CircleAvatar(
                radius: 25,
                backgroundColor: soraBlush,
                foregroundColor: soraPink,
                child: Icon(icon, size: 23),
              ),
              const SizedBox(height: 12),
              Text(
                title,
                textAlign: TextAlign.center,
                style:
                    const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
              ),
              if (detail != null)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Text(detail!,
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: soraMuted, height: 1.5)),
                ),
              if (action != null)
                Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: action,
                ),
            ],
          ),
        ),
      );
}
