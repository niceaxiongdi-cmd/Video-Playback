import 'package:flutter/material.dart';

const soraInk = Color(0xff292337);
const soraMuted = Color(0xff6e6176);
const soraPink = Color(0xffb13168);
const soraCanvas = Color(0xfffff9fc);
const soraLine = Color(0xfff0e5ed);
const soraBlush = Color(0xffffe8f1);

const soraGradient = LinearGradient(
  begin: Alignment.topLeft,
  end: Alignment.bottomRight,
  colors: [Color(0xffffe4ed), Color(0xffece6ff)],
);

final _soraColors = ColorScheme.fromSeed(seedColor: soraPink).copyWith(
  primary: soraPink,
  primaryContainer: soraBlush,
  onPrimaryContainer: soraPink,
  surface: Colors.white,
  onSurface: soraInk,
  onSurfaceVariant: soraMuted,
  outline: soraLine,
  outlineVariant: soraLine,
);

OutlineInputBorder _fieldBorder(Color color) => OutlineInputBorder(
      borderRadius: BorderRadius.circular(16),
      borderSide: BorderSide(color: color),
    );

final soraPlayTheme = ThemeData(
  colorScheme: _soraColors,
  scaffoldBackgroundColor: soraCanvas,
  appBarTheme: const AppBarTheme(
    backgroundColor: soraCanvas,
    foregroundColor: soraInk,
    surfaceTintColor: Colors.transparent,
    centerTitle: false,
    titleSpacing: 18,
    titleTextStyle: TextStyle(
      fontSize: 21,
      color: soraInk,
      fontWeight: FontWeight.w800,
    ),
  ),
  navigationBarTheme: NavigationBarThemeData(
    height: 66,
    backgroundColor: Colors.white,
    surfaceTintColor: Colors.transparent,
    indicatorColor: soraBlush,
    labelTextStyle: WidgetStateProperty.resolveWith((states) => TextStyle(
          fontSize: 11,
          fontWeight: states.contains(WidgetState.selected)
              ? FontWeight.w700
              : FontWeight.w500,
          color: states.contains(WidgetState.selected) ? soraPink : soraMuted,
        )),
  ),
  chipTheme: const ChipThemeData(
    backgroundColor: Colors.white,
    selectedColor: soraBlush,
    side: BorderSide(color: soraLine),
    shape: StadiumBorder(),
    showCheckmark: false,
  ),
  tabBarTheme: const TabBarTheme(
    indicatorSize: TabBarIndicatorSize.label,
    indicatorColor: soraPink,
    dividerColor: soraLine,
    dividerHeight: 1,
    labelColor: soraInk,
    unselectedLabelColor: soraMuted,
    labelStyle: TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
    unselectedLabelStyle: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
  ),
  inputDecorationTheme: InputDecorationTheme(
    filled: true,
    fillColor: Colors.white,
    border: _fieldBorder(soraLine),
    enabledBorder: _fieldBorder(soraLine),
    focusedBorder: _fieldBorder(soraPink),
    contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
  ),
  useMaterial3: true,
);
