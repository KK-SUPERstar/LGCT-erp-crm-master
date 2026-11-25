import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'core/api_client.dart';
import 'core/app_state.dart';
import 'core/storage.dart';
import 'pages/home_page.dart';
import 'pages/login_page.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Storage.init();
  runApp(const ErpApp());
}

class ErpApp extends StatelessWidget {
  const ErpApp({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(
      create: (_) => AppState(),
      child: MaterialApp(
        title: '进销存',
        debugShowCheckedModeBanner: false,
        theme: ThemeData(
          colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF1668DC)),
          useMaterial3: true,
          appBarTheme: const AppBarTheme(centerTitle: false),
        ),
        routes: {
          '/login': (_) => const LoginPage(),
          '/home': (_) => const HomePage(),
        },
        home: const _Bootstrap(),
      ),
    );
  }
}

/// 启动引导：恢复登录态 → 已登录进首页，否则登录页；监听 401 会话过期
class _Bootstrap extends StatefulWidget {
  const _Bootstrap();

  @override
  State<_Bootstrap> createState() => _BootstrapState();
}

class _BootstrapState extends State<_Bootstrap> {
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    _init();
    // 401 会话过期 → 全局跳回登录页
    ApiClient.sessionExpired.addListener(_onExpired);
  }

  @override
  void dispose() {
    ApiClient.sessionExpired.removeListener(_onExpired);
    super.dispose();
  }

  void _onExpired() {
    if (!mounted) return;
    Navigator.of(context).pushNamedAndRemoveUntil('/login', (r) => false);
  }

  Future<void> _init() async {
    await context.read<AppState>().restore();
    if (!mounted) return;
    setState(() => _ready = true);
  }

  @override
  Widget build(BuildContext context) {
    if (!_ready) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    return context.watch<AppState>().loggedIn ? const HomePage() : const LoginPage();
  }
}
