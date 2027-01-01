import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'build_info.dart';
import 'format.dart';
import 'image_cache_service.dart';
import 'models.dart';
import 'session_store.dart';
import 'settings_store.dart';
import 'settings_models.dart';
import 'theme.dart';

class SystemSettingsView extends StatefulWidget {
  const SystemSettingsView({super.key, required this.controller});

  final AppController controller;

  @override
  State<SystemSettingsView> createState() => _SystemSettingsViewState();
}

class _SystemSettingsViewState extends State<SystemSettingsView> {
  static const _modes = {'hourly': '每小时', 'daily': '每天', 'weekly': '每周'};
  static const _weekdays = {
    1: '周一',
    2: '周二',
    3: '周三',
    4: '周四',
    5: '周五',
    6: '周六',
    7: '周日',
  };
  static const _platforms = ['自建外部系统', '电商平台', '线下门店 POS'];
  static const _engines = [
    EnginePreset('supabase', 'Supabase', 5432, true),
    EnginePreset('neon', 'Neon', 5432, true),
    EnginePreset('aliyun', '阿里云 RDS PostgreSQL', 5432, true),
    EnginePreset('tencent', '腾讯云 PostgreSQL', 5432, true),
    EnginePreset('huawei', '华为云 RDS PostgreSQL', 5432, true),
    EnginePreset('selfhost', '自建 / 其他 PostgreSQL', 5432, false),
  ];

  final ScrollController _scroll = ScrollController();
  final SettingsStore _store = SettingsStore();
  final TextEditingController _verifyPassword = TextEditingController();
  final TextEditingController _intervalCtrl = TextEditingController(text: '24');
  final TextEditingController _hourCtrl = TextEditingController(text: '2');
  final TextEditingController _minuteCtrl = TextEditingController(text: '30');

  int _tab = 0;
  ImageCacheStats? _cacheStats;
  bool _cacheLoading = false;
  String _cacheError = '';
  IntegrationLocalConfig _integration = const IntegrationLocalConfig();
  bool _integrationLoading = true;
  bool _integrationSaving = false;

  String _backupToken = '';
  DateTime? _tokenUntil;
  Timer? _tokenTimer;
  bool _verifying = false;
  bool _loadingConfig = false;
  bool _savingConfig = false;
  bool _testing = false;
  bool _running = false;
  String _verifyError = '';
  String _configError = '';
  String _testError = '';
  String _actionMessage = '';

  BackupConfig? _config;
  List<BackupRecord> _records = const [];
  _EndpointForm? _source;
  _EndpointForm? _target;
  bool _enabled = false;
  String _mode = 'daily';
  int _weekday = 1;
  int _configRevision = 0;
  BackupTestResult? _testResult;

  @override
  void initState() {
    super.initState();
    _loadIntegration();
    _tokenTimer = Timer.periodic(
      const Duration(seconds: 20),
      (_) => _refreshTokenClock(),
    );
  }

  @override
  void dispose() {
    _tokenTimer?.cancel();
    _scroll.dispose();
    _verifyPassword.dispose();
    _intervalCtrl.dispose();
    _hourCtrl.dispose();
    _minuteCtrl.dispose();
    super.dispose();
  }

  bool get _isAdmin {
    final role = widget.controller.user?.role.toLowerCase() ?? '';
    return role == 'owner' || role == 'admin';
  }

  bool get _verified =>
      _backupToken.isNotEmpty &&
      _tokenUntil != null &&
      _tokenUntil!.isAfter(DateTime.now());

  int get _tokenMinutesLeft {
    if (_tokenUntil == null) return 0;
    final seconds = _tokenUntil!.difference(DateTime.now()).inSeconds;
    if (seconds <= 0) return 0;
    return (seconds / 60).ceil();
  }

  Future<void> _loadIntegration() async {
    final value = await _store.loadIntegration();
    if (!mounted) return;
    setState(() {
      _integration = _platforms.contains(value.platform)
          ? value
          : value.copyWith(platform: _platforms.first);
      _integrationLoading = false;
    });
  }

  void _refreshTokenClock() {
    if (!mounted || _backupToken.isEmpty) return;
    final expired =
        _tokenUntil == null || !_tokenUntil!.isAfter(DateTime.now());
    if (expired) {
      _lockBackup(showToast: true);
      return;
    }
    setState(() {});
  }

  void _toast(String message, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        behavior: SnackBarBehavior.floating,
        width: 430,
        backgroundColor: error ? AppColors.danger : AppColors.ink,
      ),
    );
  }

  void _applyConfig(BackupConfig cfg) {
    _config = cfg;
    _source = _EndpointForm.fromConfig(cfg.source);
    _target = _EndpointForm.fromConfig(cfg.target);
    _enabled = cfg.enabled;
    _mode = _modes.containsKey(cfg.scheduleMode) ? cfg.scheduleMode : 'daily';
    _weekday = cfg.weekday.clamp(1, 7);
    _setCtrl(_intervalCtrl, '${cfg.intervalHours}');
    _setCtrl(_hourCtrl, '${cfg.hour}');
    _setCtrl(_minuteCtrl, '${cfg.minute}');
    _configRevision++;
  }

  void _setCtrl(TextEditingController controller, String value) {
    if (controller.text != value) controller.text = value;
  }

  Future<void> _verifyAndLoad() async {
    final password = _verifyPassword.text;
    if (password.isEmpty) {
      setState(() => _verifyError = '请输入当前登录管理员密码');
      return;
    }
    setState(() {
      _verifying = true;
      _verifyError = '';
    });
    try {
      final verified = await widget.controller.api.verifyBackupPassword(
        password,
      );
      if (verified.token.isEmpty) {
        throw ApiException('服务未返回验证令牌');
      }
      if (!mounted) return;
      setState(() {
        _backupToken = verified.token;
        _tokenUntil = DateTime.now().add(Duration(seconds: verified.expiresIn));
        _verifyPassword.clear();
      });
      await _loadBackup(token: verified.token);
      if (mounted) {
        _toast('管理员验证通过，10 分钟内有效');
      }
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _verifyError = error.message;
        _backupToken = '';
        _tokenUntil = null;
      });
    } finally {
      if (mounted) setState(() => _verifying = false);
    }
  }

  Future<void> _loadBackup({String? token}) async {
    final active = token ?? _backupToken;
    if (active.isEmpty) return;
    setState(() {
      _loadingConfig = true;
      _configError = '';
    });
    try {
      final cfg = await widget.controller.api.getBackupConfig(active);
      final records = await widget.controller.api.listBackupRecords(active);
      if (!mounted) return;
      setState(() {
        _applyConfig(cfg);
        _records = records;
        _loadingConfig = false;
      });
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() => _loadingConfig = false);
      if (_isAuthError(error)) {
        _lockBackup(showToast: true, message: error.message);
      } else {
        setState(() => _configError = error.message);
      }
    }
  }

  bool _isAuthError(ApiException error) {
    return error.status == 403 ||
        error.status == 401 ||
        error.message.contains('二次验证');
  }

  void _lockBackup({bool showToast = false, String? message}) {
    if (!mounted) return;
    _tokenTimer?.cancel();
    setState(() {
      _backupToken = '';
      _tokenUntil = null;
      _config = null;
      _source = null;
      _target = null;
      _records = const [];
      _testResult = null;
      _configError = '';
      _testError = '';
      _actionMessage = '';
    });
    _tokenTimer = Timer.periodic(
      const Duration(seconds: 20),
      (_) => _refreshTokenClock(),
    );
    if (showToast) {
      _toast(message ?? '二次验证已失效，请重新输入管理员密码', error: true);
    }
  }

  Map<String, dynamic> _configBody() {
    return {
      'enabled': _enabled,
      'source': _source!.toJson(),
      'target': _target!.toJson(),
      'scheduleMode': _mode,
      'intervalHours': int.tryParse(_intervalCtrl.text.trim()) ?? 24,
      'weekday': _weekday,
      'hour': int.tryParse(_hourCtrl.text.trim()) ?? 2,
      'minute': int.tryParse(_minuteCtrl.text.trim()) ?? 30,
    };
  }

  String? _validateEndpoint(_EndpointForm? form, String label) {
    if (form == null) return '$label参数未加载';
    if (form.host.trim().isEmpty) return '请填写$label主机地址';
    if (form.database.trim().isEmpty) return '请填写$label数据库名';
    if (form.user.trim().isEmpty) return '请填写$label用户名';
    return null;
  }

  Future<void> _saveConfig() async {
    if (!_verified || _source == null || _target == null) return;
    if (_enabled) {
      final sourceError = _validateEndpoint(_source, '源数据库');
      final targetError = _validateEndpoint(_target, '备份数据库');
      if (sourceError != null) {
        _toast(sourceError, error: true);
        return;
      }
      if (targetError != null) {
        _toast(targetError, error: true);
        return;
      }
    }
    setState(() {
      _savingConfig = true;
      _actionMessage = '';
    });
    try {
      final cfg = await widget.controller.api.saveBackupConfig(
        _backupToken,
        _configBody(),
      );
      if (!mounted) return;
      setState(() {
        _applyConfig(cfg);
        _testResult = null;
        _actionMessage = '备份配置已保存';
      });
      _toast('备份配置已保存');
    } on ApiException catch (error) {
      if (!mounted) return;
      if (_isAuthError(error)) {
        _lockBackup(showToast: true, message: error.message);
      } else {
        _toast(error.message, error: true);
      }
    } finally {
      if (mounted) setState(() => _savingConfig = false);
    }
  }

  Future<void> _testConnection(String scope) async {
    if (!_verified || _source == null || _target == null) return;
    if (scope == 'source' || scope == 'both') {
      final error = _validateEndpoint(_source, '源数据库');
      if (error != null) {
        _toast(error, error: true);
        return;
      }
    }
    if (scope == 'target' || scope == 'both') {
      final error = _validateEndpoint(_target, '备份数据库');
      if (error != null) {
        _toast(error, error: true);
        return;
      }
    }
    setState(() {
      _testing = true;
      _testError = '';
      _actionMessage = '';
    });
    try {
      final result = await widget.controller.api.testBackupConnection(
        _backupToken,
        scope: scope,
        source: _source!.toJson(),
        target: _target!.toJson(),
      );
      if (!mounted) return;
      setState(() => _testResult = result);
      final failed = [
        result.source,
        result.target,
      ].where((side) => side != null && !side.ok);
      if (failed.isEmpty) {
        _toast('数据库连接测试通过');
      } else {
        _toast('部分连接未通过，请查看测试结果', error: true);
      }
    } on ApiException catch (error) {
      if (!mounted) return;
      if (_isAuthError(error)) {
        _lockBackup(showToast: true, message: error.message);
      } else {
        setState(() => _testError = error.message);
      }
    } finally {
      if (mounted) setState(() => _testing = false);
    }
  }

  Future<void> _confirmRunBackup() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('立即执行全量备份？'),
        content: SizedBox(
          width: 460,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                '备份会先清空备份库中的现有业务表，再把源库数据完整写入。执行期间请保持客户端和服务端运行。',
                style: AppText.body,
              ),
              const SizedBox(height: 12),
              _KeyValueLine(
                label: '源数据库',
                value: _config?.source.host ?? '未配置',
                mono: true,
              ),
              _KeyValueLine(
                label: '备份数据库',
                value: _config?.target.host ?? '未配置',
                mono: true,
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton.icon(
            onPressed: () => Navigator.pop(context, true),
            icon: const Icon(Icons.play_arrow_rounded, size: 18),
            label: const Text('开始备份'),
          ),
        ],
      ),
    );
    if (confirmed == true) await _runBackup();
  }

  Future<void> _runBackup() async {
    if (!_verified) return;
    setState(() {
      _running = true;
      _testError = '';
      _actionMessage = '正在执行全量备份，请勿关闭客户端…';
    });
    try {
      final result = await widget.controller.api.runBackupNow(_backupToken);
      if (!mounted) return;
      setState(() {
        _actionMessage =
            '备份完成：${result.tables} 张表 / ${formatInt(result.rows)} 行 / '
            '${(result.durationMs / 1000).toStringAsFixed(1)} 秒';
      });
      _toast('备份完成：${result.tables} 张表 / ${formatInt(result.rows)} 行');
      await _loadBackup();
    } on ApiException catch (error) {
      if (!mounted) return;
      if (_isAuthError(error)) {
        _lockBackup(showToast: true, message: error.message);
      } else {
        setState(() => _testError = error.message);
        _toast(error.message, error: true);
      }
    } finally {
      if (mounted) setState(() => _running = false);
    }
  }

  Future<void> _saveIntegration() async {
    setState(() => _integrationSaving = true);
    await _store.saveIntegration(_integration);
    if (!mounted) return;
    setState(() => _integrationSaving = false);
    _toast('外部系统对接配置已保存到本机');
  }

  Future<void> _requestSync() async {
    if (!_integration.enabled) {
      _toast('请先启用外部系统对接', error: true);
      return;
    }
    final next = _integration.copyWith(lastRequestedAt: DateTime.now());
    setState(() => _integration = next);
    await _store.saveIntegration(next);
    if (!mounted) return;
    _toast('同步请求已登记；真实同步由服务端任务执行');
  }

  String get _scheduleSummary {
    if (_mode == 'hourly') {
      return '每 ${int.tryParse(_intervalCtrl.text) ?? 1} 小时执行一次';
    }
    final hour = int.tryParse(_hourCtrl.text) ?? 0;
    final minute = int.tryParse(_minuteCtrl.text) ?? 0;
    final clock =
        '${hour.toString().padLeft(2, '0')}:'
        '${minute.toString().padLeft(2, '0')}';
    if (_mode == 'weekly') {
      return '每${_weekdays[_weekday] ?? '周一'} $clock 执行';
    }
    return '每天 $clock 执行';
  }

  String get _lastRunText {
    final lastRun = _config?.lastRunAt;
    if (lastRun == null) return '暂无执行记录';
    final state = _config?.lastStatus == 'success' ? '成功' : '失败';
    return '${formatDate(lastRun)} · $state';
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _SettingsTabs(
          index: _tab,
          onChanged: (index) {
            setState(() => _tab = index);
            if (index == 2) _loadCacheStats();
          },
        ),
        const SizedBox(height: 16),
        Expanded(
          child: Scrollbar(
            controller: _scroll,
            thumbVisibility: true,
            child: SingleChildScrollView(
              controller: _scroll,
              padding: const EdgeInsets.only(right: 10, bottom: 6),
              child: switch (_tab) {
                0 => _buildIntegrations(),
                1 => _buildAccount(),
                _ => _buildImageCache(),
              },
            ),
          ),
        ),
      ],
    );
  }

  String get _cacheTenantId =>
      '${widget.controller.api.baseUrl}|'
      '${widget.controller.user?.id ?? 'anonymous'}';

  Future<void> _loadCacheStats() async {
    if (_cacheLoading) return;
    setState(() {
      _cacheLoading = true;
      _cacheError = '';
    });
    try {
      final stats = await ImageCacheService.instance.statsForTenant(
        _cacheTenantId,
      );
      if (!mounted || _tab != 2) return;
      setState(() => _cacheStats = stats);
    } catch (error) {
      if (!mounted || _tab != 2) return;
      setState(() => _cacheError = '读取缓存信息失败：$error');
    } finally {
      if (mounted && _tab == 2) setState(() => _cacheLoading = false);
    }
  }

  Future<void> _clearImageCache() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('清理图片缓存'),
        content: const Text('只会删除当前账号在本机保存的商品缩略图，云端原图不受影响。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('清理'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() => _cacheLoading = true);
    try {
      await ImageCacheService.instance.clearTenant(_cacheTenantId);
      if (!mounted) return;
      setState(() => _cacheStats = null);
      await _loadCacheStats();
    } catch (error) {
      if (!mounted) return;
      setState(() => _cacheError = '清理缓存失败：$error');
    } finally {
      if (mounted) setState(() => _cacheLoading = false);
    }
  }

  String _formatCacheBytes(int bytes) {
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(1)} KB';
    if (bytes < 1024 * 1024 * 1024) {
      return '${(bytes / 1024 / 1024).toStringAsFixed(1)} MB';
    }
    return '${(bytes / 1024 / 1024 / 1024).toStringAsFixed(2)} GB';
  }

  Widget _buildImageCache() {
    final stats = _cacheStats;
    final used = stats == null ? 0 : stats.bytes;
    final maxBytes = stats?.maxBytes ?? kDefaultImageCacheBytes;
    final ratio = maxBytes <= 0 ? 0.0 : (used / maxBytes).clamp(0.0, 1.0);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Panel(
          title: '商品图片缓存',
          subtitle: '内存缓存 + 本机磁盘缓存，命中后不再请求云端',
          icon: Icons.photo_library_outlined,
          trailing: _StatusPill(
            label: '磁盘上限 ${_formatCacheBytes(maxBytes)}',
            tone: _PillTone.neutral,
            icon: Icons.storage_outlined,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_cacheError.isNotEmpty) ...[
                Text(
                  _cacheError,
                  style: const TextStyle(color: AppColors.danger, fontSize: 12.5),
                ),
                const SizedBox(height: 12),
              ],
              _CacheRow(
                label: '缓存目录',
                value: stats?.directory ?? '正在读取…',
              ),
              const SizedBox(height: 10),
              _CacheRow(
                label: '缩略图文件',
                value: stats == null ? '—' : '${stats.fileCount} 个',
              ),
              const SizedBox(height: 10),
              _CacheRow(
                label: '当前占用',
                value:
                    '${_formatCacheBytes(used)} / ${_formatCacheBytes(maxBytes)}',
              ),
              const SizedBox(height: 12),
              ClipRRect(
                borderRadius: BorderRadius.circular(4),
                child: LinearProgressIndicator(
                  value: ratio,
                  minHeight: 6,
                  backgroundColor: AppColors.brandSoft,
                  color: ratio > 0.9 ? AppColors.danger : AppColors.brand,
                ),
              ),
              const SizedBox(height: 14),
              Text(
                '缩略图固定为 256×256 WebP，按最近访问时间淘汰；'
                '缓存按账号与服务器隔离，不会读取其他账号的图片。'
                '查看商品大图时才会单独下载原图。',
                style: TextStyle(
                  color: AppColors.muted,
                  fontSize: 12.5,
                  height: 1.55,
                ),
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  OutlinedButton.icon(
                    onPressed: _cacheLoading ? null : _loadCacheStats,
                    icon: const Icon(Icons.refresh_rounded, size: 16),
                    label: const Text('刷新'),
                  ),
                  const SizedBox(width: 10),
                  OutlinedButton.icon(
                    onPressed: _cacheLoading || stats == null || stats.fileCount == 0
                        ? null
                        : _clearImageCache,
                    icon: const Icon(Icons.delete_outline_rounded, size: 16),
                    label: const Text('清理当前账号缓存'),
                  ),
                  const Spacer(),
                  if (_cacheLoading)
                    const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildIntegrations() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Panel(
          title: '数据库备份',
          subtitle: '仅 owner / admin 可用，需管理员密码二次验证',
          icon: Icons.storage_outlined,
          trailing: _verified
              ? _StatusPill(
                  label: '验证通过 · 剩余 $_tokenMinutesLeft 分钟',
                  tone: _PillTone.success,
                  icon: Icons.shield_outlined,
                )
              : const _StatusPill(
                  label: '未验证',
                  tone: _PillTone.neutral,
                  icon: Icons.lock_outline_rounded,
                ),
          child: !_isAdmin
              ? const _LockedMessage(
                  title: '当前账号不是管理员',
                  detail: '数据库备份涉及生产数据，仅 owner / admin 可以查看和操作。',
                )
              : !_verified
              ? _buildVerifyBody()
              : _buildBackupBody(),
        ),
        const SizedBox(height: 16),
        _buildExternalSync(),
      ],
    );
  }

  Widget _buildVerifyBody() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 42,
              height: 42,
              decoration: BoxDecoration(
                color: AppColors.brandSoft,
                borderRadius: BorderRadius.circular(9),
              ),
              child: const Icon(
                Icons.lock_outline_rounded,
                size: 20,
                color: AppColors.brand,
              ),
            ),
            const SizedBox(width: 12),
            const Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '备份管理已锁定',
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: AppColors.ink,
                    ),
                  ),
                  SizedBox(height: 4),
                  Text(
                    '输入当前登录管理员账号的密码，换取 10 分钟有效的操作令牌。密码只用于本次验证，不会保存在本机。',
                    style: AppText.small,
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 18),
        Wrap(
          spacing: 10,
          runSpacing: 10,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            SizedBox(
              width: 300,
              child: TextField(
                controller: _verifyPassword,
                obscureText: true,
                autofocus: true,
                onSubmitted: (_) => _verifyAndLoad(),
                decoration: const InputDecoration(
                  hintText: '管理员账户密码',
                  prefixIcon: Icon(Icons.key_outlined, size: 18),
                ),
              ),
            ),
            SizedBox(
              height: 44,
              child: FilledButton.icon(
                onPressed: _verifying ? null : _verifyAndLoad,
                icon: _verifying
                    ? const SizedBox(
                        width: 15,
                        height: 15,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.shield_outlined, size: 18),
                label: Text(_verifying ? '验证中…' : '管理员验证'),
              ),
            ),
          ],
        ),
        if (_verifyError.isNotEmpty) ...[
          const SizedBox(height: 12),
          _InlineError(message: _verifyError),
        ],
      ],
    );
  }

  Widget _buildBackupBody() {
    if (_loadingConfig && _config == null) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 30),
        child: Center(
          child: SizedBox(
            width: 24,
            height: 24,
            child: CircularProgressIndicator(strokeWidth: 2.4),
          ),
        ),
      );
    }
    if (_config == null) {
      return Column(
        children: [
          if (_configError.isNotEmpty) _InlineError(message: _configError),
          const SizedBox(height: 12),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              OutlinedButton.icon(
                onPressed: _loadingConfig ? null : () => _loadBackup(),
                icon: const Icon(Icons.refresh_rounded, size: 17),
                label: Text(_loadingConfig ? '加载中…' : '重新加载配置'),
              ),
            ],
          ),
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: _SwitchLine(
                title: '启用定时备份',
                detail: '关闭后只保留手动备份，后台调度器不再自动执行',
                value: _enabled,
                onChanged: (value) => setState(() => _enabled = value),
              ),
            ),
            const SizedBox(width: 16),
            _StatusPill(
              label: _lastRunText,
              tone: _config?.lastStatus == 'success'
                  ? _PillTone.success
                  : _PillTone.neutral,
              icon: Icons.history_rounded,
            ),
            const SizedBox(width: 8),
            OutlinedButton.icon(
              onPressed: () => _lockBackup(),
              icon: const Icon(Icons.lock_outline_rounded, size: 16),
              label: const Text('锁定'),
            ),
          ],
        ),
        if (_configError.isNotEmpty) ...[
          const SizedBox(height: 12),
          _InlineError(message: _configError),
        ],
        const SizedBox(height: 16),
        LayoutBuilder(
          builder: (context, constraints) {
            final wide = constraints.maxWidth >= 900;
            final source = _source == null
                ? const SizedBox.shrink()
                : _EndpointCard(
                    key: const ValueKey('backup-source'),
                    title: '源数据库（要备份的库）',
                    detail: '当前 ERP 生产数据所在实例',
                    value: _source!,
                    revision: _configRevision,
                    onChanged: (value) => _source = value,
                  );
            final target = _target == null
                ? const SizedBox.shrink()
                : _EndpointCard(
                    key: const ValueKey('backup-target'),
                    title: '备份数据库（目标库）',
                    detail: '必须与源库表结构一致，执行时会被覆盖',
                    value: _target!,
                    revision: _configRevision,
                    onChanged: (value) => _target = value,
                  );
            if (!wide) {
              return Column(
                children: [source, const SizedBox(height: 12), target],
              );
            }
            return Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(child: source),
                const SizedBox(width: 14),
                Expanded(child: target),
              ],
            );
          },
        ),
        const SizedBox(height: 14),
        _buildScheduleCard(),
        if (_testResult != null) ...[
          const SizedBox(height: 14),
          _TestResultPanel(result: _testResult!),
        ],
        if (_testError.isNotEmpty) ...[
          const SizedBox(height: 12),
          _InlineError(message: _testError),
        ],
        if (_actionMessage.isNotEmpty) ...[
          const SizedBox(height: 12),
          _InfoStrip(message: _actionMessage),
        ],
        const SizedBox(height: 16),
        _buildActions(),
        const SizedBox(height: 18),
        _buildRecords(),
      ],
    );
  }

  Widget _buildScheduleCard() {
    final numberStyle = Theme.of(context).textTheme.bodyMedium;
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 15),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(
                Icons.schedule_rounded,
                size: 17,
                color: AppColors.brand,
              ),
              const SizedBox(width: 7),
              const Text(
                '备份频率',
                style: TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink,
                ),
              ),
              const Spacer(),
              Text(_scheduleSummary, style: AppText.small),
            ],
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 10,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              _ModeChip(
                label: '每小时',
                selected: _mode == 'hourly',
                onTap: () => setState(() => _mode = 'hourly'),
              ),
              _ModeChip(
                label: '每天',
                selected: _mode == 'daily',
                onTap: () => setState(() => _mode = 'daily'),
              ),
              _ModeChip(
                label: '每周',
                selected: _mode == 'weekly',
                onTap: () => setState(() => _mode = 'weekly'),
              ),
              const SizedBox(width: 8),
              if (_mode == 'hourly') ...[
                SizedBox(
                  width: 76,
                  child: TextField(
                    controller: _intervalCtrl,
                    style: numberStyle,
                    keyboardType: TextInputType.number,
                    textAlign: TextAlign.center,
                    decoration: const InputDecoration(
                      isDense: true,
                      contentPadding: EdgeInsets.symmetric(vertical: 11),
                    ),
                  ),
                ),
                const Text('小时 / 次', style: AppText.small),
              ] else ...[
                if (_mode == 'weekly')
                  SizedBox(
                    width: 104,
                    child: _SmallDropdown<int>(
                      value: _weekday,
                      items: _weekdays,
                      onChanged: (value) => setState(() => _weekday = value),
                    ),
                  ),
                SizedBox(
                  width: 64,
                  child: TextField(
                    controller: _hourCtrl,
                    style: numberStyle,
                    keyboardType: TextInputType.number,
                    textAlign: TextAlign.center,
                    decoration: const InputDecoration(
                      isDense: true,
                      contentPadding: EdgeInsets.symmetric(vertical: 11),
                    ),
                  ),
                ),
                const Text(':'),
                SizedBox(
                  width: 64,
                  child: TextField(
                    controller: _minuteCtrl,
                    style: numberStyle,
                    keyboardType: TextInputType.number,
                    textAlign: TextAlign.center,
                    decoration: const InputDecoration(
                      isDense: true,
                      contentPadding: EdgeInsets.symmetric(vertical: 11),
                    ),
                  ),
                ),
                const Text('执行', style: AppText.small),
              ],
            ],
          ),
          const SizedBox(height: 9),
          const Text(
            '定时任务由服务端进程按分钟检查；立即备份不受此频率限制。',
            style: TextStyle(fontSize: 11, color: AppColors.faint),
          ),
        ],
      ),
    );
  }

  Widget _buildActions() {
    return Wrap(
      alignment: WrapAlignment.end,
      crossAxisAlignment: WrapCrossAlignment.center,
      spacing: 8,
      runSpacing: 8,
      children: [
        if (_running)
          const Padding(
            padding: EdgeInsets.only(right: 6),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox(
                  width: 15,
                  height: 15,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
                SizedBox(width: 8),
                Text('备份执行中…', style: AppText.small),
              ],
            ),
          ),
        OutlinedButton.icon(
          onPressed: _testing || _running
              ? null
              : () => _testConnection('source'),
          icon: const Icon(Icons.cable_rounded, size: 16),
          label: const Text('测试源库'),
        ),
        OutlinedButton.icon(
          onPressed: _testing || _running
              ? null
              : () => _testConnection('target'),
          icon: const Icon(Icons.cable_rounded, size: 16),
          label: const Text('测试备份库'),
        ),
        OutlinedButton.icon(
          onPressed: _testing || _running
              ? null
              : () => _testConnection('both'),
          icon: _testing
              ? const SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.bolt_outlined, size: 16),
          label: Text(_testing ? '测试中…' : '测试全部'),
        ),
        FilledButton.tonalIcon(
          onPressed: _savingConfig || _running ? null : _saveConfig,
          icon: _savingConfig
              ? const SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.save_outlined, size: 17),
          label: Text(_savingConfig ? '保存中…' : '保存配置'),
        ),
        FilledButton.icon(
          onPressed: _running ? null : _confirmRunBackup,
          icon: const Icon(Icons.play_arrow_rounded, size: 18),
          label: Text(_running ? '执行中…' : '立即备份'),
        ),
      ],
    );
  }

  Widget _buildRecords() {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
            child: Row(
              children: [
                const Icon(
                  Icons.receipt_long_outlined,
                  size: 17,
                  color: AppColors.muted,
                ),
                const SizedBox(width: 8),
                const Text(
                  '最近备份记录',
                  style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                    color: AppColors.ink,
                  ),
                ),
                const Spacer(),
                Text('最近 ${_records.length} 条', style: AppText.label),
                const SizedBox(width: 4),
                IconButton(
                  tooltip: '刷新记录',
                  onPressed: _loadingConfig ? null : () => _loadBackup(),
                  icon: const Icon(Icons.refresh_rounded, size: 16),
                  visualDensity: VisualDensity.compact,
                ),
              ],
            ),
          ),
          const Divider(height: 1),
          if (_records.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 28),
              child: Center(
                child: Text('暂无备份记录，首次执行后会显示在这里', style: AppText.small),
              ),
            )
          else
            _BackupRecordTable(records: _records),
        ],
      ),
    );
  }

  Widget _buildExternalSync() {
    final enabled = _integration.enabled;
    return _Panel(
      title: '外部系统对接',
      subtitle: '配置仅保存在这台电脑，不会上传接口密钥',
      icon: Icons.hub_outlined,
      trailing: _StatusPill(
        label: enabled ? '已启用' : '未启用',
        tone: enabled ? _PillTone.success : _PillTone.neutral,
        icon: enabled ? Icons.check_circle_outline : Icons.pause_circle_outline,
      ),
      child: _integrationLoading
          ? const Padding(
              padding: EdgeInsets.symmetric(vertical: 26),
              child: Center(
                child: SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
              ),
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _SwitchLine(
                  title: '启用外部系统同步',
                  detail: '开启后可在本页提交同步提示，真实数据同步由服务端任务执行',
                  value: enabled,
                  onChanged: (value) => setState(() {
                    _integration = _integration.copyWith(enabled: value);
                  }),
                ),
                const SizedBox(height: 16),
                LayoutBuilder(
                  builder: (context, constraints) {
                    final wide = constraints.maxWidth >= 860;
                    final platform = Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('对接平台', style: AppText.label),
                        const SizedBox(height: 7),
                        _SmallDropdown<String>(
                          value: _integration.platform,
                          items: {for (final value in _platforms) value: value},
                          onChanged: (value) => setState(() {
                            _integration = _integration.copyWith(
                              platform: value,
                            );
                          }),
                        ),
                      ],
                    );
                    final key = Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('接口密钥', style: AppText.label),
                        const SizedBox(height: 7),
                        Container(
                          height: 44,
                          padding: const EdgeInsets.symmetric(horizontal: 13),
                          decoration: BoxDecoration(
                            color: AppColors.surfaceAlt,
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(color: AppColors.border),
                          ),
                          child: const Row(
                            children: [
                              Icon(
                                Icons.key_off_outlined,
                                size: 16,
                                color: AppColors.faint,
                              ),
                              SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  '••••••••  由服务端环境变量维护',
                                  style: TextStyle(
                                    fontSize: 12.5,
                                    color: AppColors.muted,
                                  ),
                                ),
                              ),
                              _StatusPill(
                                label: '不落库',
                                tone: _PillTone.neutral,
                              ),
                            ],
                          ),
                        ),
                      ],
                    );
                    if (!wide) {
                      return Column(
                        children: [platform, const SizedBox(height: 14), key],
                      );
                    }
                    return Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(flex: 3, child: platform),
                        const SizedBox(width: 18),
                        Expanded(flex: 5, child: key),
                      ],
                    );
                  },
                ),
                const SizedBox(height: 16),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 10,
                  ),
                  decoration: BoxDecoration(
                    color: AppColors.warningSoft,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: const Row(
                    children: [
                      Icon(
                        Icons.info_outline_rounded,
                        size: 16,
                        color: AppColors.warning,
                      ),
                      SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          '本页只保存启用状态和平台类型。密钥掩码仅作展示，原生客户端不读取、不写入、不记录密钥明文。',
                          style: TextStyle(
                            fontSize: 11.5,
                            height: 1.4,
                            color: Color(0xFF8A5A12),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    Text(
                      _integration.lastRequestedAt == null
                          ? '尚未发起同步提示'
                          : '最近请求：${formatDate(_integration.lastRequestedAt!)}',
                      style: AppText.label,
                    ),
                    const Spacer(),
                    OutlinedButton.icon(
                      onPressed: _requestSync,
                      icon: const Icon(Icons.sync_rounded, size: 17),
                      label: const Text('立即同步'),
                    ),
                    const SizedBox(width: 8),
                    FilledButton.tonalIcon(
                      onPressed: _integrationSaving ? null : _saveIntegration,
                      icon: _integrationSaving
                          ? const SizedBox(
                              width: 14,
                              height: 14,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.save_outlined, size: 17),
                      label: Text(_integrationSaving ? '保存中…' : '保存配置'),
                    ),
                  ],
                ),
              ],
            ),
    );
  }

  Widget _buildAccount() {
    final user = widget.controller.user;
    final role = (user?.role ?? '').toLowerCase();
    final roleLabel = switch (role) {
      'owner' => '所有者',
      'admin' => '管理员',
      'manager' => '经理',
      _ => user?.role ?? '未知',
    };
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Panel(
          title: '当前账号',
          subtitle: '登录信息与权限范围',
          icon: Icons.badge_outlined,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 52,
                height: 52,
                decoration: BoxDecoration(
                  color: AppColors.brand,
                  borderRadius: BorderRadius.circular(10),
                ),
                alignment: Alignment.center,
                child: Text(
                  (user?.name.isNotEmpty == true)
                      ? user!.name.substring(0, 1)
                      : '?',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 21,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Text(
                          user?.name ?? '未登录',
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w600,
                            color: AppColors.ink,
                          ),
                        ),
                        const SizedBox(width: 8),
                        _StatusPill(
                          label: roleLabel,
                          tone: role == 'owner'
                              ? _PillTone.brand
                              : _PillTone.neutral,
                        ),
                      ],
                    ),
                    const SizedBox(height: 5),
                    Text(user?.email ?? '—', style: AppText.small),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        _InfoChip(
                          icon: Icons.shopping_bag_outlined,
                          label:
                              '商品 ${formatInt(widget.controller.products.length)}',
                        ),
                        _InfoChip(
                          icon: Icons.local_shipping_outlined,
                          label:
                              '采购 ${formatInt(widget.controller.purchaseStats.count)}',
                        ),
                        _InfoChip(
                          icon: Icons.point_of_sale_outlined,
                          label:
                              '销售 ${formatInt(widget.controller.saleStats.count)}',
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        _Panel(
          title: '服务连接',
          subtitle: '原生客户端直连现有 ERP API，不加载网页',
          icon: Icons.dns_outlined,
          child: Column(
            children: [
              _KeyValueLine(
                label: 'API 服务地址',
                value: widget.controller.api.baseUrl,
                mono: true,
              ),
              _KeyValueLine(
                label: '服务状态',
                value: widget.controller.error == null
                    ? '连接正常 · 最近同步 ${widget.controller.lastUpdated ?? '—'}'
                    : '连接异常 · ${widget.controller.error}',
                valueColor: widget.controller.error == null
                    ? AppColors.success
                    : AppColors.danger,
              ),
              _KeyValueLine(
                label: '构建版本',
                value: kBuildLabel,
                mono: true,
              ),
              _KeyValueLine(
                label: '本机会话',
                value: SessionStore().filePath,
                mono: true,
              ),
              _KeyValueLine(
                label: '本机设置',
                value: SettingsStore().filePath,
                mono: true,
                last: true,
              ),
              const SizedBox(height: 12),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  OutlinedButton.icon(
                    onPressed: () async {
                      await widget.controller.refresh();
                      if (!mounted) return;
                      _toast(
                        widget.controller.error == null
                            ? '数据已刷新'
                            : '刷新失败：${widget.controller.error}',
                        error: widget.controller.error != null,
                      );
                    },
                    icon: const Icon(Icons.refresh_rounded, size: 17),
                    label: const Text('刷新数据'),
                  ),
                  const SizedBox(width: 8),
                  TextButton.icon(
                    onPressed: () => widget.controller.logout(),
                    icon: const Icon(Icons.logout_rounded, size: 16),
                    label: const Text('退出登录'),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        const _Panel(
          title: '本地配置',
          subtitle: '外部系统对接设置保存在本机',
          icon: Icons.folder_outlined,
          child: _LocalConfigNote(),
        ),
      ],
    );
  }
}

class _CacheRow extends StatelessWidget {
  const _CacheRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 92,
          child: Text(
            label,
            style: const TextStyle(
              color: AppColors.muted,
              fontSize: 12.5,
              height: 1.5,
            ),
          ),
        ),
        Expanded(
          child: SelectableText(
            value,
            style: const TextStyle(
              color: AppColors.ink,
              fontSize: 12.5,
              height: 1.5,
            ),
          ),
        ),
      ],
    );
  }
}

class _SettingsTabs extends StatelessWidget {
  const _SettingsTabs({required this.index, required this.onChanged});

  final int index;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: Container(
        padding: const EdgeInsets.all(4),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(9),
          border: Border.all(color: AppColors.border),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            _TabItem(
              icon: Icons.hub_outlined,
              label: '对接与导入',
              selected: index == 0,
              onTap: () => onChanged(0),
            ),
            const SizedBox(width: 4),
            _TabItem(
              icon: Icons.person_outline_rounded,
              label: '账号与连接',
              selected: index == 1,
              onTap: () => onChanged(1),
            ),
            const SizedBox(width: 4),
            _TabItem(
              icon: Icons.photo_library_outlined,
              label: '图片缓存',
              selected: index == 2,
              onTap: () => onChanged(2),
            ),
          ],
        ),
      ),
    );
  }
}

class _TabItem extends StatelessWidget {
  const _TabItem({
    required this.icon,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: selected ? AppColors.brandSoft : Colors.transparent,
      borderRadius: BorderRadius.circular(6),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(6),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 10),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                icon,
                size: 17,
                color: selected ? AppColors.brand : AppColors.muted,
              ),
              const SizedBox(width: 7),
              Text(
                label,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                  color: selected ? AppColors.brand : AppColors.muted,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Panel extends StatelessWidget {
  const _Panel({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.child,
    this.trailing,
  });

  final String title;
  final String subtitle;
  final IconData icon;
  final Widget child;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.borderSoft),
        boxShadow: const [
          BoxShadow(
            color: Color(0x080C1D39),
            blurRadius: 18,
            offset: Offset(0, 5),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 16, 16, 15),
            child: Row(
              children: [
                Container(
                  width: 34,
                  height: 34,
                  decoration: BoxDecoration(
                    color: AppColors.brandSoft,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Icon(icon, size: 18, color: AppColors.brand),
                ),
                const SizedBox(width: 11),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: AppColors.ink,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(subtitle, style: AppText.small),
                    ],
                  ),
                ),
                if (trailing != null) ...[const SizedBox(width: 12), trailing!],
              ],
            ),
          ),
          const Divider(height: 1),
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 16, 18, 18),
            child: child,
          ),
        ],
      ),
    );
  }
}

class _EndpointForm {
  final String engine;
  final String host;
  final String port;
  final String database;
  final String user;
  final String password;
  final bool ssl;
  final bool hasPassword;

  const _EndpointForm({
    required this.engine,
    required this.host,
    required this.port,
    required this.database,
    required this.user,
    required this.password,
    required this.ssl,
    required this.hasPassword,
  });

  factory _EndpointForm.fromConfig(BackupEndpointConfig config) {
    return _EndpointForm(
      engine: config.engine,
      host: config.host,
      port: '${config.port}',
      database: config.database,
      user: config.user,
      password: '',
      ssl: config.ssl,
      hasPassword: config.hasPassword,
    );
  }

  _EndpointForm copyWith({
    String? engine,
    String? host,
    String? port,
    String? database,
    String? user,
    String? password,
    bool? ssl,
  }) {
    return _EndpointForm(
      engine: engine ?? this.engine,
      host: host ?? this.host,
      port: port ?? this.port,
      database: database ?? this.database,
      user: user ?? this.user,
      password: password ?? this.password,
      ssl: ssl ?? this.ssl,
      hasPassword: hasPassword,
    );
  }

  Map<String, dynamic> toJson() => {
    'engine': engine,
    'host': host.trim(),
    'port': int.tryParse(port.trim()) ?? 5432,
    'database': database.trim(),
    'user': user.trim(),
    'password': password,
    'ssl': ssl,
  };
}

class _EndpointCard extends StatefulWidget {
  const _EndpointCard({
    super.key,
    required this.title,
    required this.detail,
    required this.value,
    required this.revision,
    required this.onChanged,
  });

  final String title;
  final String detail;
  final _EndpointForm value;
  final int revision;
  final ValueChanged<_EndpointForm> onChanged;

  @override
  State<_EndpointCard> createState() => _EndpointCardState();
}

class _EndpointCardState extends State<_EndpointCard> {
  late final TextEditingController _host;
  late final TextEditingController _port;
  late final TextEditingController _database;
  late final TextEditingController _user;
  late final TextEditingController _password;
  late String _engine;
  late bool _ssl;

  @override
  void initState() {
    super.initState();
    _host = TextEditingController(text: widget.value.host);
    _port = TextEditingController(text: widget.value.port);
    _database = TextEditingController(text: widget.value.database);
    _user = TextEditingController(text: widget.value.user);
    _password = TextEditingController();
    _engine = widget.value.engine;
    _ssl = widget.value.ssl;
  }

  @override
  void didUpdateWidget(covariant _EndpointCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.revision != widget.revision) {
      _set(_host, widget.value.host);
      _set(_port, widget.value.port);
      _set(_database, widget.value.database);
      _set(_user, widget.value.user);
      _password.clear();
      _engine = widget.value.engine;
      _ssl = widget.value.ssl;
    }
  }

  void _set(TextEditingController controller, String value) {
    if (controller.text != value) controller.text = value;
  }

  @override
  void dispose() {
    _host.dispose();
    _port.dispose();
    _database.dispose();
    _user.dispose();
    _password.dispose();
    super.dispose();
  }

  void _emit({String? password}) {
    widget.onChanged(
      widget.value.copyWith(
        engine: _engine,
        host: _host.text,
        port: _port.text,
        database: _database.text,
        user: _user.text,
        password: password ?? _password.text,
        ssl: _ssl,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 13, 14, 14),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      widget.title,
                      style: const TextStyle(
                        fontSize: 13.5,
                        fontWeight: FontWeight.w600,
                        color: AppColors.ink,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(widget.detail, style: AppText.label),
                  ],
                ),
              ),
              if (widget.value.hasPassword)
                const _StatusPill(
                  label: '密码已保存',
                  tone: _PillTone.success,
                  icon: Icons.key_outlined,
                ),
            ],
          ),
          const SizedBox(height: 13),
          const Text('数据库类型', style: AppText.label),
          const SizedBox(height: 6),
          _SmallDropdown<String>(
            value: _engine,
            items: {
              for (final preset in _SystemSettingsViewState._engines)
                preset.value: preset.label,
            },
            onChanged: (value) {
              final preset = _SystemSettingsViewState._engines.firstWhere(
                (item) => item.value == value,
              );
              setState(() {
                _engine = value;
                _port.text = '${preset.port}';
                _ssl = preset.ssl;
              });
              _emit();
            },
          ),
          const SizedBox(height: 11),
          Row(
            children: [
              Expanded(
                flex: 3,
                child: _LabeledField(
                  label: '主机地址',
                  controller: _host,
                  hint: 'db.xxxx.supabase.co',
                  onChanged: (_) => _emit(),
                ),
              ),
              const SizedBox(width: 9),
              Expanded(
                flex: 1,
                child: _LabeledField(
                  label: '端口',
                  controller: _port,
                  hint: '5432',
                  numeric: true,
                  onChanged: (_) => _emit(),
                ),
              ),
            ],
          ),
          const SizedBox(height: 11),
          Row(
            children: [
              Expanded(
                child: _LabeledField(
                  label: '数据库名',
                  controller: _database,
                  hint: 'postgres',
                  onChanged: (_) => _emit(),
                ),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: _LabeledField(
                  label: '用户名',
                  controller: _user,
                  hint: 'postgres',
                  onChanged: (_) => _emit(),
                ),
              ),
            ],
          ),
          const SizedBox(height: 11),
          _LabeledField(
            label: '密码',
            controller: _password,
            hint: widget.value.hasPassword ? '已保存，留空则不修改' : '数据库密码',
            obscure: true,
            onChanged: (_) => _emit(),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              const Expanded(
                child: Text(
                  '使用 SSL 加密连接',
                  style: TextStyle(fontSize: 12.5, color: AppColors.ink2),
                ),
              ),
              Switch(
                value: _ssl,
                onChanged: (value) {
                  setState(() => _ssl = value);
                  _emit();
                },
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _LabeledField extends StatelessWidget {
  const _LabeledField({
    required this.label,
    required this.controller,
    required this.hint,
    required this.onChanged,
    this.numeric = false,
    this.obscure = false,
  });

  final String label;
  final TextEditingController controller;
  final String hint;
  final ValueChanged<String> onChanged;
  final bool numeric;
  final bool obscure;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: AppText.label),
        const SizedBox(height: 5),
        TextField(
          controller: controller,
          obscureText: obscure,
          keyboardType: numeric ? TextInputType.number : TextInputType.text,
          onChanged: onChanged,
          style: const TextStyle(fontSize: 13, color: AppColors.ink),
          decoration: InputDecoration(
            hintText: hint,
            isDense: true,
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 11,
              vertical: 12,
            ),
          ),
        ),
      ],
    );
  }
}

class _SmallDropdown<T> extends StatelessWidget {
  const _SmallDropdown({
    required this.value,
    required this.items,
    required this.onChanged,
  });

  final T value;
  final Map<T, String> items;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 44,
      padding: const EdgeInsets.symmetric(horizontal: 11),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.border),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<T>(
          value: value,
          isExpanded: true,
          icon: const Icon(
            Icons.keyboard_arrow_down_rounded,
            size: 18,
            color: AppColors.muted,
          ),
          style: const TextStyle(fontSize: 12.5, color: AppColors.ink),
          items: [
            for (final entry in items.entries)
              DropdownMenuItem<T>(value: entry.key, child: Text(entry.value)),
          ],
          onChanged: (next) {
            if (next != null) onChanged(next);
          },
        ),
      ),
    );
  }
}

class _ModeChip extends StatelessWidget {
  const _ModeChip({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: selected ? AppColors.brand : AppColors.surface,
      borderRadius: BorderRadius.circular(6),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(6),
        child: Container(
          width: 86,
          height: 34,
          padding: const EdgeInsets.symmetric(horizontal: 13),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(6),
            border: Border.all(
              color: selected ? AppColors.brand : AppColors.border,
            ),
          ),
          alignment: Alignment.center,
          child: Text(
            label,
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
              color: selected ? Colors.white : AppColors.ink2,
            ),
          ),
        ),
      ),
    );
  }
}

class _SwitchLine extends StatelessWidget {
  const _SwitchLine({
    required this.title,
    required this.detail,
    required this.value,
    required this.onChanged,
  });

  final String title;
  final String detail;
  final bool value;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(13, 10, 8, 10),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(9),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: AppColors.ink,
                  ),
                ),
                const SizedBox(height: 2),
                Text(detail, style: AppText.label),
              ],
            ),
          ),
          Switch(value: value, onChanged: onChanged),
        ],
      ),
    );
  }
}

class _TestResultPanel extends StatelessWidget {
  const _TestResultPanel({required this.result});

  final BackupTestResult result;

  @override
  Widget build(BuildContext context) {
    final children = <Widget>[
      if (result.source != null)
        _TestSideCard(title: '源数据库', side: result.source!),
      if (result.source != null && result.target != null)
        const SizedBox(height: 10),
      if (result.target != null)
        _TestSideCard(title: '备份数据库', side: result.target!),
    ];
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 13),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Row(
            children: [
              Icon(
                Icons.network_check_rounded,
                size: 17,
                color: AppColors.brand,
              ),
              SizedBox(width: 7),
              Text(
                '连接测试结果',
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink,
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          ...children,
        ],
      ),
    );
  }
}

class _TestSideCard extends StatelessWidget {
  const _TestSideCard({required this.title, required this.side});

  final String title;
  final BackupTestSide side;

  @override
  Widget build(BuildContext context) {
    final ok = side.ok;
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
      decoration: BoxDecoration(
        color: ok ? AppColors.successSoft : AppColors.dangerSoft,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(
          color: ok ? const Color(0xFFBFEBD9) : const Color(0xFFF6CACA),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                ok ? Icons.check_circle_outline : Icons.error_outline,
                size: 16,
                color: ok ? AppColors.success : AppColors.danger,
              ),
              const SizedBox(width: 7),
              Text(
                '$title · ${ok ? '连接成功' : '连接失败'}',
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w600,
                  color: ok ? AppColors.success : AppColors.danger,
                ),
              ),
              const Spacer(),
              if (ok)
                Text(
                  '连接 ${side.latencyMs} ms · 查询 ${side.queryMs} ms',
                  style: const TextStyle(fontSize: 11, color: AppColors.muted),
                ),
            ],
          ),
          if (ok) ...[
            const SizedBox(height: 7),
            Wrap(
              spacing: 16,
              runSpacing: 4,
              children: [
                Text(
                  '数据库 ${side.database} · ${side.tables} 张表',
                  style: AppText.label,
                ),
                Text(
                  '地址 ${side.ip.isEmpty ? side.host : side.ip}',
                  style: AppText.label,
                ),
                Text(
                  '所在地 ${side.location.isEmpty ? '未知' : side.location}',
                  style: AppText.label,
                ),
              ],
            ),
          ] else ...[
            const SizedBox(height: 5),
            Text(
              side.message.isEmpty ? '无法建立连接' : side.message,
              style: const TextStyle(fontSize: 11.5, color: AppColors.danger),
            ),
          ],
        ],
      ),
    );
  }
}

class _BackupRecordTable extends StatelessWidget {
  const _BackupRecordTable({required this.records});

  final List<BackupRecord> records;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          height: 38,
          padding: const EdgeInsets.symmetric(horizontal: 14),
          color: AppColors.surfaceAlt,
          child: const Row(
            children: [
              SizedBox(width: 152, child: Text('开始时间', style: AppText.label)),
              SizedBox(width: 68, child: Text('触发', style: AppText.label)),
              SizedBox(width: 72, child: Text('状态', style: AppText.label)),
              SizedBox(width: 126, child: Text('表 / 行', style: AppText.label)),
              SizedBox(width: 76, child: Text('耗时', style: AppText.label)),
              Expanded(child: Text('信息', style: AppText.label)),
            ],
          ),
        ),
        for (var i = 0; i < records.length; i++)
          _BackupRecordRow(record: records[i], striped: i.isOdd),
      ],
    );
  }
}

class _BackupRecordRow extends StatelessWidget {
  const _BackupRecordRow({required this.record, required this.striped});

  final BackupRecord record;
  final bool striped;

  @override
  Widget build(BuildContext context) {
    final statusColor = switch (record.status) {
      'success' => AppColors.success,
      'failed' => AppColors.danger,
      _ => AppColors.warning,
    };
    final statusLabel = switch (record.status) {
      'success' => '成功',
      'failed' => '失败',
      _ => '执行中',
    };
    final duration = record.durationMs >= 1000
        ? '${(record.durationMs / 1000).toStringAsFixed(1)}s'
        : '${record.durationMs}ms';
    return Container(
      height: 42,
      padding: const EdgeInsets.symmetric(horizontal: 14),
      color: striped ? AppColors.surfaceAlt.withValues(alpha: 0.5) : null,
      child: Row(
        children: [
          SizedBox(
            width: 152,
            child: Text(
              record.startedAt == null ? '—' : formatDate(record.startedAt!),
              style: AppText.number,
            ),
          ),
          SizedBox(
            width: 68,
            child: Text(
              record.triggerType == 'manual' ? '手动' : '定时',
              style: const TextStyle(fontSize: 12, color: AppColors.ink2),
            ),
          ),
          SizedBox(
            width: 72,
            child: Row(
              children: [
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    color: statusColor,
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 5),
                Text(
                  statusLabel,
                  style: TextStyle(fontSize: 11.5, color: statusColor),
                ),
              ],
            ),
          ),
          SizedBox(
            width: 126,
            child: Text(
              '${record.tables} 张 / ${formatInt(record.rows)} 行',
              style: AppText.number,
            ),
          ),
          SizedBox(width: 76, child: Text(duration, style: AppText.number)),
          Expanded(
            child: Text(
              record.message.isEmpty ? '—' : record.message,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 11.5, color: AppColors.muted),
            ),
          ),
        ],
      ),
    );
  }
}

class _LockedMessage extends StatelessWidget {
  const _LockedMessage({required this.title, required this.detail});

  final String title;
  final String detail;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Icon(
          Icons.lock_outline_rounded,
          size: 20,
          color: AppColors.faint,
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink,
                ),
              ),
              const SizedBox(height: 4),
              Text(detail, style: AppText.small),
            ],
          ),
        ),
      ],
    );
  }
}

class _InlineError extends StatelessWidget {
  const _InlineError({required this.message});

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
        children: [
          const Icon(Icons.error_outline, size: 16, color: AppColors.danger),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(fontSize: 12, color: AppColors.danger),
            ),
          ),
        ],
      ),
    );
  }
}

class _InfoStrip extends StatelessWidget {
  const _InfoStrip({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: AppColors.brandSoft,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        children: [
          const Icon(Icons.info_outline, size: 16, color: AppColors.brand),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(fontSize: 12, color: AppColors.brandDark),
            ),
          ),
        ],
      ),
    );
  }
}

enum _PillTone { neutral, success, brand, warning, danger }

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.label, required this.tone, this.icon});

  final String label;
  final _PillTone tone;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final (fg, bg) = switch (tone) {
      _PillTone.success => (AppColors.success, AppColors.successSoft),
      _PillTone.brand => (AppColors.brand, AppColors.brandSoft),
      _PillTone.warning => (AppColors.warning, AppColors.warningSoft),
      _PillTone.danger => (AppColors.danger, AppColors.dangerSoft),
      _PillTone.neutral => (AppColors.muted, AppColors.surfaceAlt),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(5),
        border: Border.all(color: fg.withValues(alpha: 0.18)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 12, color: fg),
            const SizedBox(width: 4),
          ],
          Flexible(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 10.5, color: fg),
            ),
          ),
        ],
      ),
    );
  }
}

class _InfoChip extends StatelessWidget {
  const _InfoChip({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 13, color: AppColors.muted),
          const SizedBox(width: 5),
          Text(
            label,
            style: const TextStyle(fontSize: 11, color: AppColors.muted),
          ),
        ],
      ),
    );
  }
}

class _KeyValueLine extends StatelessWidget {
  const _KeyValueLine({
    required this.label,
    required this.value,
    this.mono = false,
    this.last = false,
    this.valueColor,
  });

  final String label;
  final String value;
  final bool mono;
  final bool last;
  final Color? valueColor;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 11),
      decoration: BoxDecoration(
        border: last
            ? null
            : const Border(bottom: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: 150, child: Text(label, style: AppText.label)),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              value,
              style:
                  (mono
                          ? AppText.mono
                          : const TextStyle(
                              fontSize: 12.5,
                              color: AppColors.ink2,
                            ))
                      .copyWith(color: valueColor),
            ),
          ),
        ],
      ),
    );
  }
}

class _LocalConfigNote extends StatelessWidget {
  const _LocalConfigNote();

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: const [
        Text(
          '外部系统对接的启用状态、平台类型和最近同步提示时间保存在本机 '
          'settings.json；登录会话仍使用独立文件，备份配置保存在服务端。',
          style: AppText.body,
        ),
        SizedBox(height: 8),
        Text(
          '本客户端不保存数据库密码明文，也不保存外部系统接口密钥。',
          style: TextStyle(fontSize: 11.5, color: AppColors.faint),
        ),
      ],
    );
  }
}
