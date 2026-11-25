import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'home_screen.dart';
import 'login_screen.dart';
import 'theme.dart';

class IdurarApp extends StatefulWidget {
  const IdurarApp({super.key});

  @override
  State<IdurarApp> createState() => _IdurarAppState();
}

class _IdurarAppState extends State<IdurarApp> {
  final AppController _controller = AppController();

  @override
  void initState() {
    super.initState();
    _controller.bootstrap();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'IDURAR ERP Native',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(),
      home: AnimatedBuilder(
        animation: _controller,
        builder: (context, _) {
          return switch (_controller.phase) {
            AppPhase.booting => const _BootingScreen(),
            AppPhase.signedOut => LoginScreen(controller: _controller),
            AppPhase.signedIn => HomeScreen(controller: _controller),
          };
        },
      ),
    );
  }
}

class _BootingScreen extends StatelessWidget {
  const _BootingScreen();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.navy,
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 54,
              height: 54,
              decoration: BoxDecoration(
                color: AppColors.brand,
                borderRadius: BorderRadius.circular(12),
              ),
              alignment: Alignment.center,
              child: const Text(
                'E',
                style: TextStyle(
                  color: Colors.white,
                  fontSize: 30,
                  fontWeight: FontWeight.w800,
                  height: 1,
                ),
              ),
            ),
            const SizedBox(height: 22),
            const Text(
              'IDURAR ERP',
              style: TextStyle(
                color: Colors.white,
                fontSize: 15,
                fontWeight: FontWeight.w700,
                letterSpacing: 2,
              ),
            ),
            const SizedBox(height: 18),
            const SizedBox(
              width: 120,
              child: LinearProgressIndicator(
                minHeight: 2,
                color: AppColors.brand,
                backgroundColor: Color(0xFF1B3455),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
