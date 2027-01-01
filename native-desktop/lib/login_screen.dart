import 'package:material_ui/material_ui.dart';

import '../app_controller.dart';
import '../server_admin_dialog.dart';
import '../theme.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.controller});

  final AppController controller;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  late final TextEditingController _email = TextEditingController(
    text: 'admin@admin.com',
  );
  late final TextEditingController _password = TextEditingController();
  late final TextEditingController _server;
  final FocusNode _passwordFocus = FocusNode();
  bool _remember = true;
  bool _showServer = false;

  @override
  void initState() {
    super.initState();
    _server = TextEditingController(text: _lastServerUrl());
    _showServer = !_isLocalServer(_server.text);
    _email.addListener(_refresh);
    _password.addListener(_refresh);
  }

  String _lastServerUrl() {
    final raw = widget.controller.api.baseUrl.trim();
    return raw.replaceFirst(RegExp(r'/+api/?$'), '');
  }

  bool _isLocalServer(String value) {
    final host = Uri.tryParse(value)?.host ?? '';
    return host == '127.0.0.1' || host == 'localhost';
  }

  void _refresh() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _email.removeListener(_refresh);
    _password.removeListener(_refresh);
    _email.dispose();
    _password.dispose();
    _server.dispose();
    _passwordFocus.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (widget.controller.loading) return;
    if (_email.text.trim().isEmpty || _password.text.trim().isEmpty) {
      setState(() {});
      return;
    }
    await widget.controller.login(
      email: _email.text,
      password: _password.text,
      serverUrl: _server.text,
      remember: _remember,
    );
  }

  Future<void> _openServerAdmin() {
    return showServerAdminDialog(
      context,
      serverUrl: _server.text,
      instanceToken: widget.controller.api.instanceToken,
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.canvas,
      body: LayoutBuilder(
        builder: (context, constraints) {
          if (constraints.maxWidth >= 1000) {
            return Row(
              children: [
                Expanded(flex: 6, child: _BrandPanel()),
                Expanded(
                  flex: 5,
                  child: Center(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 40,
                        vertical: 32,
                      ),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 420),
                        child: _LoginCard(
                          email: _email,
                          password: _password,
                          server: _server,
                          passwordFocus: _passwordFocus,
                          remember: _remember,
                          showServer: _showServer,
                          loading: widget.controller.loading,
                          error: widget.controller.authError,
                          onRemember: (value) =>
                              setState(() => _remember = value ?? false),
                          onToggleServer: () =>
                              setState(() => _showServer = !_showServer),
                          onSubmit: _submit,
                          onOpenServerAdmin: _openServerAdmin,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            );
          }

          return SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(24, 32, 24, 36),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _CompactBrand(),
                const SizedBox(height: 28),
                _LoginCard(
                  email: _email,
                  password: _password,
                  server: _server,
                  passwordFocus: _passwordFocus,
                  remember: _remember,
                  showServer: _showServer,
                  loading: widget.controller.loading,
                  error: widget.controller.authError,
                  onRemember: (value) =>
                      setState(() => _remember = value ?? false),
                  onToggleServer: () =>
                      setState(() => _showServer = !_showServer),
                  onSubmit: _submit,
                  onOpenServerAdmin: _openServerAdmin,
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

class _BrandPanel extends StatelessWidget {
  const _BrandPanel();

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [AppColors.navy, Color(0xFF0A1D38), Color(0xFF072E58)],
        ),
      ),
      child: Stack(
        children: [
          Positioned.fill(child: CustomPaint(painter: _ShelfPatternPainter())),
          Padding(
            padding: const EdgeInsets.fromLTRB(56, 44, 56, 44),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const _BrandMark(size: 46),
                    const SizedBox(width: 14),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'LGCT ERP',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 1.8,
                          ),
                        ),
                        const SizedBox(height: 3),
                        Text(
                          'NATIVE DESKTOP / FLUTTER',
                          style: TextStyle(
                            color: Colors.white.withValues(alpha: 0.5),
                            fontSize: 10,
                            letterSpacing: 1.2,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
                const Spacer(),
                const Text(
                  'MY ERP',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 44,
                    height: 1,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -1.2,
                  ),
                ),
                const SizedBox(height: 18),
                const Text(
                  '库存、采购、销售与财务，在同一套桌面工作台里协作。',
                  style: TextStyle(
                    color: Color(0xFFC8D6EA),
                    fontSize: 17,
                    height: 1.5,
                    fontWeight: FontWeight.w500,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  'Inventory / Purchasing / Sales / Finance',
                  style: TextStyle(
                    color: Colors.white.withValues(alpha: 0.48),
                    fontSize: 11.5,
                    letterSpacing: 0.8,
                  ),
                ),
                const SizedBox(height: 30),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 8,
                  ),
                  decoration: BoxDecoration(
                    border: Border.all(
                      color: Colors.white.withValues(alpha: 0.16),
                    ),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: const Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _StatusDot(),
                      SizedBox(width: 8),
                      Text(
                        'SYSTEM ONLINE',
                        style: TextStyle(
                          color: Color(0xFFD7E4F4),
                          fontSize: 10.5,
                          fontWeight: FontWeight.w600,
                          letterSpacing: 1.4,
                        ),
                      ),
                    ],
                  ),
                ),
                const Spacer(),
                Text(
                  'V1.0 / NATIVE',
                  style: TextStyle(
                    color: Colors.white.withValues(alpha: 0.38),
                    fontSize: 10.5,
                    letterSpacing: 1.1,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _CompactBrand extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        const _BrandMark(size: 42),
        const SizedBox(width: 12),
        const Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'LGCT ERP',
              style: TextStyle(
                color: AppColors.ink,
                fontSize: 16,
                fontWeight: FontWeight.w700,
                letterSpacing: 1.3,
              ),
            ),
            SizedBox(height: 2),
            Text(
              'NATIVE DESKTOP / FLUTTER',
              style: TextStyle(
                color: AppColors.faint,
                fontSize: 9.5,
                letterSpacing: 0.9,
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _LoginCard extends StatelessWidget {
  const _LoginCard({
    required this.email,
    required this.password,
    required this.server,
    required this.passwordFocus,
    required this.remember,
    required this.showServer,
    required this.loading,
    required this.error,
    required this.onRemember,
    required this.onToggleServer,
    required this.onSubmit,
    required this.onOpenServerAdmin,
  });

  final TextEditingController email;
  final TextEditingController password;
  final TextEditingController server;
  final FocusNode passwordFocus;
  final bool remember;
  final bool showServer;
  final bool loading;
  final String? error;
  final ValueChanged<bool?> onRemember;
  final VoidCallback onToggleServer;
  final VoidCallback onSubmit;
  final VoidCallback onOpenServerAdmin;

  @override
  Widget build(BuildContext context) {
    final canSubmit =
        email.text.trim().isNotEmpty && password.text.trim().isNotEmpty;
    return Container(
      padding: const EdgeInsets.fromLTRB(30, 30, 30, 26),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.border),
        boxShadow: const [
          BoxShadow(
            color: Color(0x141A3156),
            blurRadius: 32,
            offset: Offset(0, 14),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          const Text(
            'SECURE ACCESS',
            style: TextStyle(
              color: AppColors.faint,
              fontSize: 10,
              fontWeight: FontWeight.w600,
              letterSpacing: 1.5,
            ),
          ),
          const SizedBox(height: 12),
          const Text(
            '登录',
            style: TextStyle(fontSize: 25, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 6),
          const Text(
            '输入账号与密码以继续',
            style: TextStyle(color: AppColors.muted, fontSize: 13),
          ),
          const SizedBox(height: 24),
          if (error != null) ...[
            _ErrorBanner(message: error!),
            const SizedBox(height: 14),
          ],
          const Text('账号', style: AppText.label),
          const SizedBox(height: 7),
          TextField(
            controller: email,
            textInputAction: TextInputAction.next,
            onSubmitted: (_) => passwordFocus.requestFocus(),
            decoration: const InputDecoration(
              hintText: '邮箱或姓名',
              prefixIcon: Icon(
                Icons.alternate_email_rounded,
                size: 18,
                color: AppColors.faint,
              ),
            ),
          ),
          const SizedBox(height: 16),
          const Text('密码', style: AppText.label),
          const SizedBox(height: 7),
          TextField(
            controller: password,
            focusNode: passwordFocus,
            obscureText: true,
            onSubmitted: (_) => onSubmit(),
            decoration: const InputDecoration(
              hintText: '密码',
              prefixIcon: Icon(
                Icons.lock_outline_rounded,
                size: 18,
                color: AppColors.faint,
              ),
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Checkbox(value: remember, onChanged: onRemember),
              const Text(
                '记住我',
                style: TextStyle(fontSize: 12.5, color: AppColors.ink2),
              ),
              const Spacer(),
              TextButton(
                onPressed: onToggleServer,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.dns_outlined, size: 15),
                    const SizedBox(width: 5),
                    Text(showServer ? '收起服务器设置' : '服务器设置'),
                  ],
                ),
              ),
            ],
          ),
          if (showServer) ...[
            const SizedBox(height: 4),
            const Text('后端 API 地址', style: AppText.label),
            const SizedBox(height: 7),
            TextField(
              controller: server,
              decoration: const InputDecoration(
                hintText: 'https://你的域名',
                prefixIcon: Icon(
                  Icons.link_rounded,
                  size: 18,
                  color: AppColors.faint,
                ),
              ),
            ),
            const SizedBox(height: 6),
            const Text(
              '云服务器填 https 地址（不带协议头也按 https 处理）；本机单机版留空即可自动发现。',
              style: TextStyle(fontSize: 11, color: AppColors.faint),
            ),
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.fromLTRB(10, 9, 8, 9),
              decoration: BoxDecoration(
                color: AppColors.surfaceAlt,
                border: Border.all(color: AppColors.border),
                borderRadius: BorderRadius.circular(9),
              ),
              child: Row(
                children: [
                  Container(
                    width: 30,
                    height: 30,
                    decoration: BoxDecoration(
                      color: AppColors.brandSoft,
                      borderRadius: BorderRadius.circular(7),
                    ),
                    child: const Icon(
                      Icons.shield_outlined,
                      size: 17,
                      color: AppColors.brand,
                    ),
                  ),
                  const SizedBox(width: 9),
                  const Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '服务端管理',
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: AppColors.ink,
                          ),
                        ),
                        SizedBox(height: 2),
                        Text(
                          '管理员登录后配置数据库与连接池',
                          style: TextStyle(
                            fontSize: 10.5,
                            color: AppColors.muted,
                          ),
                        ),
                      ],
                    ),
                  ),
                  TextButton(
                    onPressed: loading ? null : onOpenServerAdmin,
                    style: TextButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      minimumSize: const Size(0, 32),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                    child: const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text('进入'),
                        SizedBox(width: 2),
                        Icon(Icons.arrow_forward_rounded, size: 14),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
          ],
          const SizedBox(height: 10),
          SizedBox(
            height: 46,
            child: FilledButton(
              onPressed: loading || !canSubmit ? null : onSubmit,
              child: loading
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : const Text('登录'),
            ),
          ),
          const SizedBox(height: 18),
          const Divider(),
          const SizedBox(height: 14),
          const Text(
            '当前为原生桌面客户端，库存模块直接调用现有 ERP API。',
            style: TextStyle(
              fontSize: 11.5,
              color: AppColors.faint,
              height: 1.5,
            ),
          ),
        ],
      ),
    );
  }
}

class _ErrorBanner extends StatelessWidget {
  const _ErrorBanner({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: AppColors.dangerSoft,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFF6CACA)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(
            Icons.error_outline_rounded,
            size: 17,
            color: AppColors.danger,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(
                fontSize: 12.5,
                color: AppColors.danger,
                height: 1.4,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _BrandMark extends StatelessWidget {
  const _BrandMark({required this.size});

  final double size;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: AppColors.brand,
        borderRadius: BorderRadius.circular(size * 0.23),
      ),
      alignment: Alignment.center,
      child: Text(
        'E',
        style: TextStyle(
          color: Colors.white,
          fontSize: size * 0.56,
          height: 1,
          fontWeight: FontWeight.w800,
          letterSpacing: -1,
        ),
      ),
    );
  }
}

class _StatusDot extends StatelessWidget {
  const _StatusDot();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 7,
      height: 7,
      decoration: const BoxDecoration(
        color: Color(0xFF38D39F),
        shape: BoxShape.circle,
      ),
    );
  }
}

class _ShelfPatternPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final line = Paint()
      ..color = Colors.white.withValues(alpha: 0.035)
      ..strokeWidth = 1;
    final block = Paint()..color = Colors.white.withValues(alpha: 0.025);

    for (var y = 90.0; y < size.height; y += 92) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), line);
      for (var x = 54.0; x < size.width; x += 122) {
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            Rect.fromLTWH(x, y - 46, 76, 34),
            const Radius.circular(3),
          ),
          block,
        );
      }
    }
    for (var x = 0.0; x < size.width; x += 122) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), line);
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
