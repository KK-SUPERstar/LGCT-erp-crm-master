import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'theme.dart';

/// 服务端管理的原生桌面弹窗。
///
/// 入口只影响服务器运维，不参与 ERP 业务登录：管理员先登录，再读写后端
/// 运行时数据库配置；保存前会强制测试连接，保存后由后端热切换连接池。
Future<void> showServerAdminDialog(
  BuildContext context, {
  required String serverUrl,
  String? instanceToken,
}) {
  return showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) =>
        ServerAdminDialog(serverUrl: serverUrl, instanceToken: instanceToken),
  );
}

class ServerAdminDialog extends StatefulWidget {
  const ServerAdminDialog({
    super.key,
    required this.serverUrl,
    this.instanceToken,
  });

  final String serverUrl;

  /// 目标为本机实例时携带的实例令牌；远程部署为 null。
  final String? instanceToken;

  @override
  State<ServerAdminDialog> createState() => _ServerAdminDialogState();
}

class _ServerAdminDialogState extends State<ServerAdminDialog> {
  late final ApiClient _api = ApiClient(
    baseUrl: widget.serverUrl,
    instanceToken: widget.instanceToken,
  );
  late final TextEditingController _username = TextEditingController(
    text: 'admin@admin.com',
  );
  late final TextEditingController _loginPassword = TextEditingController();
  final TextEditingController _host = TextEditingController();
  final TextEditingController _port = TextEditingController(text: '5432');
  final TextEditingController _database = TextEditingController();
  final TextEditingController _user = TextEditingController();
  final TextEditingController _dbPassword = TextEditingController();
  final TextEditingController _poolMax = TextEditingController(text: '20');
  final TextEditingController _idleMs = TextEditingController(text: '30000');
  final TextEditingController _connectMs = TextEditingController(text: '10000');

  bool _loggedIn = false;
  bool _busy = false;
  bool _ssl = false;
  bool _passwordSaved = false;
  String? _error;
  String? _notice;
  Map<String, dynamic>? _identity;
  Map<String, dynamic>? _active;
  Map<String, dynamic>? _pool;
  Map<String, dynamic>? _poolStatus;
  String _source = 'env';
  String? _updatedAt;
  Map<String, dynamic>? _lastTest;

  @override
  void dispose() {
    _username.dispose();
    _loginPassword.dispose();
    _host.dispose();
    _port.dispose();
    _database.dispose();
    _user.dispose();
    _dbPassword.dispose();
    _poolMax.dispose();
    _idleMs.dispose();
    _connectMs.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    final account = _username.text.trim();
    if (account.isEmpty || _loginPassword.text.isEmpty) {
      setState(() => _error = '请输入服务端管理员账号和密码');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final response = await _api.postJson(
        'server-admin/login',
        body: {'username': account, 'password': _loginPassword.text},
      );
      final result = _resultOf(response);
      _api.token = (result['token'] ?? '').toString();
      _identity = (result['identity'] as Map?)?.cast<String, dynamic>();
      _loggedIn = true;
      _loginPassword.clear();
      await _loadConfig();
    } catch (err) {
      _handleError(err);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _loadConfig() async {
    final response = await _api.getJson('server-admin/config');
    final result = _resultOf(response);
    final active = (result['active'] as Map?)?.cast<String, dynamic>();
    if (active == null) throw ApiException('服务端未返回数据库配置');
    setState(() {
      _active = active;
      _pool = (result['pool'] as Map?)?.cast<String, dynamic>();
      _poolStatus = (result['poolStatus'] as Map?)?.cast<String, dynamic>();
      _source = (result['source'] ?? 'env').toString();
      _updatedAt = result['updatedAt']?.toString();
      _identity =
          (result['admin'] as Map?)?.cast<String, dynamic>() ?? _identity;
      _host.text = (active['host'] ?? '').toString();
      _port.text = (active['port'] ?? 5432).toString();
      _database.text = (active['database'] ?? '').toString();
      _user.text = (active['user'] ?? '').toString();
      _dbPassword.clear();
      _ssl = active['ssl'] == true;
      _passwordSaved = active['hasPassword'] == true;
      final pool = _pool;
      _poolMax.text = (pool?['max'] ?? 20).toString();
      _idleMs.text = (pool?['idleTimeoutMillis'] ?? 30000).toString();
      _connectMs.text = (pool?['connectionTimeoutMillis'] ?? 10000).toString();
      _error = null;
      _notice = null;
      _lastTest = null;
    });
  }

  Map<String, dynamic> _bodyFromForm() {
    final port = int.tryParse(_port.text.trim());
    final maxConn = int.tryParse(_poolMax.text.trim());
    final idle = int.tryParse(_idleMs.text.trim());
    final connectTimeout = int.tryParse(_connectMs.text.trim());
    if (_host.text.trim().isEmpty ||
        _database.text.trim().isEmpty ||
        _user.text.trim().isEmpty) {
      throw ApiException('主机、数据库名、用户名不能为空');
    }
    if (port == null || port < 1 || port > 65535) {
      throw ApiException('端口需要是 1–65535 的整数');
    }
    if (maxConn == null || maxConn < 1 || maxConn > 100) {
      throw ApiException('连接池上限需要在 1–100 之间');
    }
    if (idle == null || idle < 1000) {
      throw ApiException('空闲回收时间不能小于 1000 毫秒');
    }
    if (connectTimeout == null || connectTimeout < 1000) {
      throw ApiException('连接超时不能小于 1000 毫秒');
    }
    return {
      'host': _host.text.trim(),
      'port': port,
      'database': _database.text.trim(),
      'user': _user.text.trim(),
      'password': _dbPassword.text,
      'ssl': _ssl,
      'pool': {
        'max': maxConn,
        'idleTimeoutMillis': idle,
        'connectionTimeoutMillis': connectTimeout,
      },
    };
  }

  Future<void> _test() async {
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
      _lastTest = null;
    });
    try {
      final body = _bodyFromForm();
      final response = await _api.postJson(
        'server-admin/test',
        body: body,
        timeout: const Duration(seconds: 25),
      );
      final result = _resultOf(response);
      setState(() {
        _lastTest =
            (result['result'] as Map?)?.cast<String, dynamic>() ?? result;
      });
    } catch (err) {
      _handleError(err);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _save() async {
    try {
      _bodyFromForm();
    } catch (err) {
      setState(() => _error = err.toString());
      return;
    }
    final confirmed = await _confirm(
      title: '保存并立即切换数据库？',
      message:
          '后端会先测试新连接，通过后写入运行时配置并重建连接池。'
          '正在使用中的请求可能短暂失败；配置错误时可通过“恢复 .env 默认”回退。',
      action: '保存并生效',
    );
    if (!confirmed) return;
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final body = _bodyFromForm();
      final response = await _api.postJson(
        'server-admin/config',
        body: body,
        timeout: const Duration(seconds: 30),
      );
      final result = _resultOf(response);
      await _applyConfigResult(result);
      setState(() {
        _notice = response['message']?.toString() ?? '数据库配置已保存';
        _lastTest = null;
      });
    } catch (err) {
      _handleError(err);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _reset() async {
    final confirmed = await _confirm(
      title: '恢复 .env 的数据库配置？',
      message:
          '将删除后端运行时配置文件，并重建连接池。'
          '如果 .env 指向的数据库不可用，保存后仍可用本弹窗重新配置。',
      action: '恢复默认',
      danger: true,
    );
    if (!confirmed) return;
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final response = await _api.postJson('server-admin/reset', body: {});
      await _applyConfigResult(_resultOf(response));
      setState(() {
        _notice = response['message']?.toString() ?? '已恢复 .env 配置';
        _lastTest = null;
      });
    } catch (err) {
      _handleError(err);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _applyConfigResult(Map<String, dynamic> result) async {
    final active = (result['active'] as Map?)?.cast<String, dynamic>();
    if (active == null) return;
    setState(() {
      _active = active;
      _pool = (result['pool'] as Map?)?.cast<String, dynamic>();
      _poolStatus = (result['poolStatus'] as Map?)?.cast<String, dynamic>();
      _source = (result['source'] ?? 'env').toString();
      _updatedAt = result['updatedAt']?.toString();
      _host.text = (active['host'] ?? '').toString();
      _port.text = (active['port'] ?? 5432).toString();
      _database.text = (active['database'] ?? '').toString();
      _user.text = (active['user'] ?? '').toString();
      _dbPassword.clear();
      _ssl = active['ssl'] == true;
      _passwordSaved = active['hasPassword'] == true;
      final pool = _pool;
      _poolMax.text = (pool?['max'] ?? 20).toString();
      _idleMs.text = (pool?['idleTimeoutMillis'] ?? 30000).toString();
      _connectMs.text = (pool?['connectionTimeoutMillis'] ?? 10000).toString();
    });
  }

  Future<bool> _confirm({
    required String title,
    required String message,
    required String action,
    bool danger = false,
  }) async {
    final result = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(title),
        content: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Text(message, style: AppText.body),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: danger
                ? FilledButton.styleFrom(backgroundColor: AppColors.danger)
                : null,
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(action),
          ),
        ],
      ),
    );
    return result ?? false;
  }

  void _handleError(Object err) {
    if (!mounted) return;
    if (err is ApiException && err.status == 401) {
      setState(() {
        _loggedIn = false;
        _api.token = null;
        _notice = null;
        _error = '管理会话已过期，请重新登录';
      });
      return;
    }
    setState(() => _error = err.toString());
  }

  Map<String, dynamic> _resultOf(Map<String, dynamic> response) {
    final result = response['result'];
    if (result is Map) return result.cast<String, dynamic>();
    return response;
  }

  @override
  Widget build(BuildContext context) {
    final maxHeight = _loggedIn ? 820.0 : 640.0;
    final height = math.min(maxHeight, MediaQuery.sizeOf(context).height - 64);
    return Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.all(24),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 780),
        child: SizedBox(
          width: 780,
          height: math.max(520.0, height),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(14),
            child: DecoratedBox(
              decoration: const BoxDecoration(color: AppColors.surface),
              child: Column(
                children: [
                  _Header(
                    loggedIn: _loggedIn,
                    busy: _busy,
                    onClose: () => Navigator.of(context).pop(),
                    identity: _identity,
                    serverUrl: widget.serverUrl,
                  ),
                  Expanded(child: _loggedIn ? _buildConfig() : _buildLogin()),
                  if (_loggedIn) _buildFooter(),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildLogin() {
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(40, 30, 40, 34),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 470),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: AppColors.brandSoft,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: const Icon(
                      Icons.admin_panel_settings_outlined,
                      color: AppColors.brand,
                      size: 24,
                    ),
                  ),
                  const SizedBox(width: 14),
                  const Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('服务端管理员登录', style: AppText.sectionTitle),
                        SizedBox(height: 4),
                        Text('登录后可修改后端数据库连接与连接池参数', style: AppText.small),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 26),
              _Banner(
                icon: Icons.info_outline_rounded,
                color: AppColors.brand,
                background: AppColors.brandSoft,
                border: const Color(0xFFCFDFFF),
                child: const Text(
                  '仅 owner / admin 账号可进入。此登录独立于 ERP 业务会话，'
                  '不会写入业务登录记录，切换数据库后仍可继续管理。',
                  style: TextStyle(
                    fontSize: 12,
                    height: 1.55,
                    color: AppColors.ink2,
                  ),
                ),
              ),
              const SizedBox(height: 22),
              const Text('管理员账号', style: AppText.label),
              const SizedBox(height: 7),
              TextField(
                controller: _username,
                enabled: !_busy,
                autofocus: true,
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
                controller: _loginPassword,
                enabled: !_busy,
                obscureText: true,
                onSubmitted: (_) => _login(),
                decoration: const InputDecoration(
                  hintText: '管理员密码',
                  prefixIcon: Icon(
                    Icons.lock_outline_rounded,
                    size: 18,
                    color: AppColors.faint,
                  ),
                ),
              ),
              if (_error != null) ...[
                const SizedBox(height: 14),
                _Banner(
                  icon: Icons.error_outline_rounded,
                  color: AppColors.danger,
                  background: AppColors.dangerSoft,
                  border: const Color(0xFFF6CACA),
                  child: Text(
                    _error!,
                    style: const TextStyle(
                      fontSize: 12,
                      color: AppColors.danger,
                      height: 1.5,
                    ),
                  ),
                ),
              ],
              const SizedBox(height: 22),
              SizedBox(
                height: 46,
                child: FilledButton.icon(
                  onPressed: _busy ? null : _login,
                  icon: _busy
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Colors.white,
                          ),
                        )
                      : const Icon(Icons.login_rounded, size: 18),
                  label: Text(_busy ? '正在验证…' : '登录服务端管理'),
                ),
              ),
              const SizedBox(height: 16),
              Text(
                '连接地址：${_api.baseUrl}',
                textAlign: TextAlign.center,
                style: AppText.mono.copyWith(color: AppColors.faint),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildConfig() {
    final active = _active ?? const <String, dynamic>{};
    final poolStatus = _poolStatus ?? const <String, dynamic>{};
    final latency = poolStatus['latencyMs'];
    final hasPoolError = poolStatus['error'] != null;

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(24, 20, 24, 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: _StatCard(
                  label: '配置来源',
                  value: _source == 'runtime' ? '手动配置' : '.env 默认',
                  hint: _source == 'runtime'
                      ? '下次启动继续使用，已保存到服务端'
                      : '未覆盖 .env，重启保持默认',
                  icon: Icons.tune_rounded,
                  color: _source == 'runtime'
                      ? AppColors.warning
                      : AppColors.brand,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _StatCard(
                  label: '当前数据库',
                  value:
                      '${active['database'] ?? '-'}@${active['host'] ?? '-'}:${active['port'] ?? '-'}',
                  hint: active['ssl'] == true ? 'SSL 已启用' : '本地明文连接',
                  icon: Icons.storage_rounded,
                  color: AppColors.success,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _StatCard(
                  label: '连接池',
                  value: hasPoolError
                      ? '不可用'
                      : '${poolStatus['total'] ?? '-'} 连接 / ${latency ?? '-'} ms',
                  hint: hasPoolError
                      ? poolStatus['error'].toString()
                      : '空闲 ${poolStatus['idle'] ?? '-'} · 等待 ${poolStatus['waiting'] ?? '-'}',
                  icon: Icons.hub_outlined,
                  color: hasPoolError ? AppColors.danger : AppColors.brand,
                ),
              ),
            ],
          ),
          if (hasPoolError) ...[
            const SizedBox(height: 12),
            _Banner(
              icon: Icons.cloud_off_rounded,
              color: AppColors.danger,
              background: AppColors.dangerSoft,
              border: const Color(0xFFF6CACA),
              child: Text(
                '当前数据库不可用：${poolStatus['error']}',
                style: const TextStyle(
                  fontSize: 12,
                  color: AppColors.danger,
                  height: 1.5,
                ),
              ),
            ),
          ],
          const SizedBox(height: 20),
          _SectionTitle(
            icon: Icons.dns_outlined,
            title: 'PostgreSQL 连接',
            subtitle: '保存时会先建立临时连接验证，通过后才替换正在使用的连接池。',
            trailing: _source == 'runtime' && _updatedAt != null
                ? Text('更新于 ${_shortTime(_updatedAt!)}', style: AppText.label)
                : null,
          ),
          const SizedBox(height: 12),
          _FormCard(
            child: Column(
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      flex: 3,
                      child: _field(
                        '主机',
                        _host,
                        '127.0.0.1',
                        icon: Icons.computer_rounded,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      flex: 1,
                      child: _field(
                        '端口',
                        _port,
                        '5432',
                        keyboardType: TextInputType.number,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: _field(
                        '数据库名',
                        _database,
                        'lgct_erp',
                        icon: Icons.storage_outlined,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: _field(
                        '用户名',
                        _user,
                        'postgres',
                        icon: Icons.person_outline_rounded,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: _field(
                        '密码',
                        _dbPassword,
                        _passwordSaved ? '留空则沿用已保存密码' : '数据库密码',
                        obscure: true,
                        icon: Icons.key_rounded,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('连接安全', style: AppText.label),
                          const SizedBox(height: 7),
                          Container(
                            height: 44,
                            padding: const EdgeInsets.symmetric(horizontal: 12),
                            decoration: BoxDecoration(
                              color: AppColors.surfaceAlt,
                              border: Border.all(color: AppColors.border),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Row(
                              children: [
                                Icon(
                                  _ssl
                                      ? Icons.lock_rounded
                                      : Icons.lock_open_rounded,
                                  size: 17,
                                  color: _ssl
                                      ? AppColors.success
                                      : AppColors.faint,
                                ),
                                const SizedBox(width: 8),
                                const Expanded(
                                  child: Text(
                                    'SSL 加密连接',
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      color: AppColors.ink2,
                                    ),
                                  ),
                                ),
                                Switch(
                                  value: _ssl,
                                  onChanged: _busy
                                      ? null
                                      : (value) => setState(() => _ssl = value),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 18),
          const _SectionTitle(
            icon: Icons.speed_rounded,
            title: '连接池参数',
            subtitle: '影响并发查询能力与故障恢复速度，保存后立即应用。',
          ),
          const SizedBox(height: 12),
          _FormCard(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: _field(
                    '最大连接数',
                    _poolMax,
                    '20',
                    suffix: '1–100',
                    keyboardType: TextInputType.number,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: _field(
                    '空闲回收 (ms)',
                    _idleMs,
                    '30000',
                    suffix: '≥1000',
                    keyboardType: TextInputType.number,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: _field(
                    '连接超时 (ms)',
                    _connectMs,
                    '10000',
                    suffix: '≥1000',
                    keyboardType: TextInputType.number,
                  ),
                ),
              ],
            ),
          ),
          if (_lastTest != null) ...[
            const SizedBox(height: 12),
            _Banner(
              icon: Icons.check_circle_outline_rounded,
              color: AppColors.success,
              background: AppColors.successSoft,
              border: const Color(0xFFBDE9D8),
              child: Text(
                '连接成功 · ${_lastTest!['database'] ?? _database.text} · '
                '${_lastTest!['version'] ?? 'PostgreSQL'}'
                '${_lastTest!['latencyMs'] != null ? ' · ${_lastTest!['latencyMs']} ms' : ''}',
                style: const TextStyle(
                  fontSize: 12,
                  color: AppColors.success,
                  height: 1.5,
                ),
              ),
            ),
          ],
          if (_notice != null) ...[
            const SizedBox(height: 12),
            _Banner(
              icon: Icons.task_alt_rounded,
              color: AppColors.brand,
              background: AppColors.brandSoft,
              border: const Color(0xFFCFDFFF),
              child: Text(
                _notice!,
                style: const TextStyle(
                  fontSize: 12,
                  color: AppColors.brandDark,
                  height: 1.5,
                ),
              ),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 12),
            _Banner(
              icon: Icons.error_outline_rounded,
              color: AppColors.danger,
              background: AppColors.dangerSoft,
              border: const Color(0xFFF6CACA),
              child: Text(
                _error!,
                style: const TextStyle(
                  fontSize: 12,
                  color: AppColors.danger,
                  height: 1.5,
                ),
              ),
            ),
          ],
          const SizedBox(height: 14),
          Text(
            '运行时配置保存在服务端 data/server-config.json，数据库密码加密落盘；'
            '“恢复 .env 默认”会删除该文件并重建连接池。',
            style: AppText.small.copyWith(fontSize: 11.5),
          ),
        ],
      ),
    );
  }

  Widget _buildFooter() {
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 14, 24, 14),
      decoration: const BoxDecoration(
        color: AppColors.surfaceAlt,
        border: Border(top: BorderSide(color: AppColors.border)),
      ),
      child: Row(
        children: [
          TextButton.icon(
            onPressed: _busy ? null : _reset,
            icon: const Icon(Icons.restart_alt_rounded, size: 18),
            label: const Text('恢复 .env 默认'),
          ),
          const Spacer(),
          OutlinedButton.icon(
            onPressed: _busy ? null : _test,
            icon: const Icon(Icons.network_check_rounded, size: 18),
            label: const Text('测试连接'),
          ),
          const SizedBox(width: 10),
          FilledButton.icon(
            onPressed: _busy ? null : _save,
            icon: _busy
                ? const SizedBox(
                    width: 15,
                    height: 15,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Icon(Icons.save_outlined, size: 18),
            label: Text(_busy ? '处理中…' : '保存并生效'),
          ),
        ],
      ),
    );
  }

  Widget _field(
    String label,
    TextEditingController controller,
    String hint, {
    bool obscure = false,
    String? suffix,
    IconData? icon,
    TextInputType? keyboardType,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: AppText.label),
        const SizedBox(height: 7),
        TextField(
          controller: controller,
          enabled: !_busy,
          obscureText: obscure,
          keyboardType: keyboardType,
          decoration: InputDecoration(
            hintText: hint,
            prefixIcon: icon == null
                ? null
                : Icon(icon, size: 17, color: AppColors.faint),
            suffixText: suffix,
          ),
        ),
      ],
    );
  }

  String _shortTime(String value) {
    final date = DateTime.tryParse(value)?.toLocal();
    if (date == null) return value;
    String two(int n) => n.toString().padLeft(2, '0');
    return '${date.year}-${two(date.month)}-${two(date.day)} '
        '${two(date.hour)}:${two(date.minute)}';
  }
}

class _Header extends StatelessWidget {
  const _Header({
    required this.loggedIn,
    required this.busy,
    required this.onClose,
    required this.identity,
    required this.serverUrl,
  });

  final bool loggedIn;
  final bool busy;
  final VoidCallback onClose;
  final Map<String, dynamic>? identity;
  final String serverUrl;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 18, 16, 18),
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [AppColors.navy, AppColors.navy2, Color(0xFF0B3D72)],
        ),
      ),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: Colors.white.withValues(alpha: 0.16)),
            ),
            child: const Icon(
              Icons.shield_outlined,
              color: Colors.white,
              size: 21,
            ),
          ),
          const SizedBox(width: 13),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  '服务端后端管理',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 17,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  loggedIn
                      ? '${identity?['name'] ?? identity?['email'] ?? '管理员'} · ${identity?['role'] ?? ''} · 会话 2 小时'
                      : 'SERVER ADMIN · 仅用于服务器运维',
                  style: TextStyle(
                    color: Colors.white.withValues(alpha: 0.62),
                    fontSize: 11.5,
                  ),
                ),
              ],
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.09),
              borderRadius: BorderRadius.circular(6),
            ),
            child: Text(
              serverUrl.replaceAll(RegExp(r'^https?://'), ''),
              style: const TextStyle(
                color: Colors.white70,
                fontSize: 11,
                fontFamily: 'Consolas',
              ),
            ),
          ),
          const SizedBox(width: 6),
          IconButton(
            tooltip: '关闭',
            onPressed: busy ? null : onClose,
            icon: Icon(
              Icons.close_rounded,
              color: Colors.white.withValues(alpha: busy ? 0.3 : 0.78),
            ),
          ),
        ],
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle({
    required this.icon,
    required this.title,
    required this.subtitle,
    this.trailing,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 18, color: AppColors.brand),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: AppText.sectionTitle.copyWith(fontSize: 14)),
              const SizedBox(height: 3),
              Text(subtitle, style: AppText.small.copyWith(fontSize: 11.5)),
            ],
          ),
        ),
        ?trailing,
      ],
    );
  }
}

class _FormCard extends StatelessWidget {
  const _FormCard({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.surface,
        border: Border.all(color: AppColors.border),
        borderRadius: BorderRadius.circular(10),
      ),
      child: child,
    );
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard({
    required this.label,
    required this.value,
    required this.hint,
    required this.icon,
    required this.color,
  });

  final String label;
  final String value;
  final String hint;
  final IconData icon;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 96,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        border: Border.all(color: AppColors.border),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, size: 15, color: color),
              const SizedBox(width: 5),
              Text(label, style: AppText.label.copyWith(fontSize: 11)),
            ],
          ),
          const Spacer(),
          Text(
            value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 13.5,
              fontWeight: FontWeight.w700,
              color: color,
            ),
          ),
          const SizedBox(height: 3),
          Text(
            hint,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: AppText.small.copyWith(fontSize: 10.5),
          ),
        ],
      ),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({
    required this.icon,
    required this.color,
    required this.background,
    required this.border,
    required this.child,
  });

  final IconData icon;
  final Color color;
  final Color background;
  final Color border;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: background,
        border: Border.all(color: border),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 16, color: color),
          const SizedBox(width: 8),
          Expanded(child: child),
        ],
      ),
    );
  }
}
