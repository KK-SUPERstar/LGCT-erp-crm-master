import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/api_client.dart';
import '../core/app_state.dart';
import '../core/storage.dart';
import '../widgets/common.dart';

/// 登录页：服务器地址（必填，存本地回填）+ 账号 + 密码 + 记住我
class LoginPage extends StatefulWidget {
  const LoginPage({super.key});

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final _formKey = GlobalKey<FormState>();
  final _serverCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  bool _remember = false;
  bool _loading = false;
  bool _obscure = true;

  @override
  void initState() {
    super.initState();
    // 回填：服务器地址 + 记住的账号
    _serverCtrl.text = Storage.serverUrl;
    if (Storage.remember) {
      final u = Storage.userJson;
      if (u.isNotEmpty) {
        try {
          final name = RegExp(r'"name"\s*:\s*"([^"]*)"').firstMatch(u)?.group(1);
          final email = RegExp(r'"email"\s*:\s*"([^"]*)"').firstMatch(u)?.group(1);
          _emailCtrl.text = (email?.isNotEmpty ?? false) ? email! : (name ?? '');
          _remember = true;
        } catch (_) {}
      }
    }
  }

  @override
  void dispose() {
    _serverCtrl.dispose();
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() => _loading = true);
    try {
      final srv = _serverCtrl.text.trim().replaceAll(RegExp(r'/+$'), '');
      await Storage.setServerUrl(srv);
      final data = await ApiClient.post('login', {
        'email': _emailCtrl.text.trim(),
        'password': _passwordCtrl.text,
        'remember': _remember,
      });
      final result = data['result'];
      if (result is! Map) throw ApiException('登录响应异常，请检查服务器地址是否正确');
      final user = AppUser.fromJson(Map<String, dynamic>.from(result));
      await context.read<AppState>().login(user, remember: _remember);
      if (!mounted) return;
      Navigator.of(context).pushNamedAndRemoveUntil('/home', (r) => false);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.message, isError: true);
    } catch (_) {
      if (!mounted) return;
      toast(context, '登录失败，请重试', isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 24),
            child: Form(
              key: _formKey,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const SizedBox(height: 8),
                  const Icon(Icons.storefront, size: 72, color: Color(0xFF1668DC)),
                  const SizedBox(height: 8),
                  const Text(
                    '进销存管理系统',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    '手机连接电脑局域网服务器使用',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 13, color: Colors.grey.shade600),
                  ),
                  const SizedBox(height: 28),
                  TextFormField(
                    controller: _serverCtrl,
                    keyboardType: TextInputType.url,
                    decoration: const InputDecoration(
                      labelText: '服务器地址',
                      hintText: 'http://192.168.1.4:8888',
                      prefixIcon: Icon(Icons.dns_outlined),
                      border: OutlineInputBorder(),
                    ),
                    validator: Validators.serverUrl,
                  ),
                  const SizedBox(height: 6),
                  Text(
                    '填电脑的局域网 IP+端口（电脑 cmd 运行 ipconfig 查 IPv4 地址），如 http://192.168.1.4:8888；手机需连与电脑同一 WiFi',
                    style: TextStyle(fontSize: 11.5, color: Colors.grey.shade600),
                  ),
                  const SizedBox(height: 16),
                  TextFormField(
                    controller: _emailCtrl,
                    decoration: const InputDecoration(
                      labelText: '用户名或邮箱',
                      prefixIcon: Icon(Icons.person_outline),
                      border: OutlineInputBorder(),
                    ),
                    validator: (v) => Validators.required(v, '用户名或邮箱'),
                  ),
                  const SizedBox(height: 16),
                  TextFormField(
                    controller: _passwordCtrl,
                    obscureText: _obscure,
                    decoration: InputDecoration(
                      labelText: '密码',
                      prefixIcon: const Icon(Icons.lock_outline),
                      border: const OutlineInputBorder(),
                      suffixIcon: IconButton(
                        icon: Icon(_obscure ? Icons.visibility_off : Icons.visibility),
                        onPressed: () => setState(() => _obscure = !_obscure),
                      ),
                    ),
                    validator: (v) => Validators.required(v, '密码'),
                    onFieldSubmitted: (_) => _loading ? null : _login(),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Checkbox(
                        value: _remember,
                        onChanged: (v) => setState(() => _remember = v ?? false),
                      ),
                      const Text('记住我'),
                    ],
                  ),
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: _loading ? null : _login,
                    style: FilledButton.styleFrom(
                      minimumSize: const Size.fromHeight(48),
                      backgroundColor: const Color(0xFF1668DC),
                    ),
                    child: _loading
                        ? const SizedBox(
                            width: 22,
                            height: 22,
                            child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white),
                          )
                        : const Text('登 录', style: TextStyle(fontSize: 16)),
                  ),
                  const SizedBox(height: 12),
                  if (Storage.serverUrl.isEmpty)
                    Text(
                      '提示：首次使用请先在下方填写电脑服务器地址',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12, color: Colors.orange.shade800),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
