import 'dart:convert';
import 'dart:io';

/// 仅客户端本地保存的对接偏好。
///
/// 与登录会话分开存放在 `%APPDATA%\\IDURAR ERP Native\\settings.json`，
/// 不包含任何密钥；接口密钥由服务端环境变量维护。
class IntegrationLocalConfig {
  final bool enabled;
  final String platform;
  final DateTime? lastRequestedAt;

  const IntegrationLocalConfig({
    this.enabled = false,
    this.platform = '自建外部系统',
    this.lastRequestedAt,
  });

  IntegrationLocalConfig copyWith({
    bool? enabled,
    String? platform,
    DateTime? lastRequestedAt,
  }) {
    return IntegrationLocalConfig(
      enabled: enabled ?? this.enabled,
      platform: platform ?? this.platform,
      lastRequestedAt: lastRequestedAt ?? this.lastRequestedAt,
    );
  }
}

class SettingsStore {
  File get _file {
    final appData = Platform.environment['APPDATA'];
    final home = Platform.environment['USERPROFILE'];
    final root = appData?.isNotEmpty == true
        ? appData!
        : (home?.isNotEmpty == true
              ? '$home\\AppData\\Roaming'
              : Directory.current.path);
    final dir = Directory('$root\\IDURAR ERP Native');
    if (!dir.existsSync()) dir.createSync(recursive: true);
    return File('${dir.path}\\settings.json');
  }

  String get filePath => _file.path;

  Future<IntegrationLocalConfig> loadIntegration() async {
    try {
      if (!_file.existsSync()) return const IntegrationLocalConfig();
      final decoded = jsonDecode(await _file.readAsString());
      if (decoded is! Map) return const IntegrationLocalConfig();
      final root = decoded.cast<String, dynamic>();
      final integration = root['integration'];
      if (integration is! Map) return const IntegrationLocalConfig();
      final json = integration.cast<String, dynamic>();
      return IntegrationLocalConfig(
        enabled: json['enabled'] == true,
        platform: (json['platform'] ?? '自建外部系统').toString(),
        lastRequestedAt: DateTime.tryParse(
          (json['lastRequestedAt'] ?? '').toString(),
        )?.toLocal(),
      );
    } catch (_) {
      return const IntegrationLocalConfig();
    }
  }

  Future<void> saveIntegration(IntegrationLocalConfig config) async {
    Map<String, dynamic> root = {};
    try {
      if (_file.existsSync()) {
        final decoded = jsonDecode(await _file.readAsString());
        if (decoded is Map) root = decoded.cast<String, dynamic>();
      }
    } catch (_) {
      root = {};
    }
    root['integration'] = {
      'enabled': config.enabled,
      'platform': config.platform,
      'lastRequestedAt': config.lastRequestedAt?.toIso8601String(),
    };
    await _file.writeAsString(jsonEncode(root), flush: true);
  }
}
