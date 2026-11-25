import 'dart:convert';
import 'dart:io';

import 'models.dart';

class SessionStore {
  String get filePath => _file.path;
  String get connectionFilePath => _connectionFile.path;

  Directory get _dir {
    final appData = Platform.environment['APPDATA'];
    final home = Platform.environment['USERPROFILE'];
    final root = appData?.isNotEmpty == true
        ? appData!
        : (home?.isNotEmpty == true
              ? '$home\\AppData\\Roaming'
              : Directory.current.path);
    final dir = Directory('$root\\IDURAR ERP Native');
    if (!dir.existsSync()) dir.createSync(recursive: true);
    return dir;
  }

  File get _file => File('${_dir.path}\\session.json');

  /// 与登录会话分开保存，退出登录或令牌失效时不删除，
  /// 用于下次启动登录页回填上次使用的后端地址。
  File get _connectionFile => File('${_dir.path}\\connection.json');

  Future<void> save(String baseUrl, AuthUser user) async {
    final data = {
      'baseUrl': baseUrl,
      'user': user.toJson(),
      'savedAt': DateTime.now().toIso8601String(),
    };
    await _file.writeAsString(jsonEncode(data), flush: true);
    await saveBaseUrl(baseUrl);
  }

  Future<void> saveBaseUrl(String baseUrl) async {
    final value = baseUrl.trim();
    if (value.isEmpty) return;
    await _connectionFile.writeAsString(
      jsonEncode({
        'baseUrl': value,
        'savedAt': DateTime.now().toIso8601String(),
      }),
      flush: true,
    );
  }

  Future<String?> loadBaseUrl() async {
    try {
      if (!_connectionFile.existsSync()) return null;
      final json = jsonDecode(await _connectionFile.readAsString());
      if (json is! Map) return null;
      final value = (json['baseUrl'] ?? '').toString().trim();
      return value.isEmpty ? null : value;
    } catch (_) {
      return null;
    }
  }

  Future<({String baseUrl, AuthUser user})?> load() async {
    try {
      if (!_file.existsSync()) return null;
      final json = jsonDecode(await _file.readAsString());
      if (json is! Map) return null;
      final map = json.cast<String, dynamic>();
      final userJson = map['user'];
      if (userJson is! Map) return null;
      final user = AuthUser.fromSessionJson(userJson.cast<String, dynamic>());
      if (user.token.isEmpty) return null;
      final baseUrl = (map['baseUrl'] ?? 'http://127.0.0.1:8890').toString();
      return (baseUrl: baseUrl, user: user);
    } catch (_) {
      return null;
    }
  }

  Future<void> clear() async {
    try {
      if (_file.existsSync()) await _file.delete();
    } catch (_) {
      // Local session cleanup is best-effort.
    }
  }
}
