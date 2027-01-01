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
    final dir = Directory('$root\\LGCT ERP Native');
    if (!dir.existsSync()) dir.createSync(recursive: true);
    return dir;
  }

  File get _file => File('${_dir.path}\\session.json');

  /// 与登录会话分开保存，退出登录或令牌失效时不删除，
  /// 用于下次启动登录页回填上次使用的后端地址。
  File get _connectionFile => File('${_dir.path}\\connection.json');

  /// 令牌是否允许落盘。
  ///
  /// 历史实现把长效 Bearer token 明文写进 session.json（位于 %APPDATA%），
  /// 同一用户下的任意程序都能读走并直接接管账号。默认改为不落盘——每次启动
  /// 重新登录；确需免登录体验时显式设置 ERP_PERSIST_TOKEN=1 恢复旧行为。
  static bool get persistToken =>
      (Platform.environment['ERP_PERSIST_TOKEN'] ?? '').trim() == '1';

  Future<void> save(String baseUrl, AuthUser user) async {
    final userJson = user.toJson();
    // load() 对空 token 返回 null，从而走登录流程
    if (!persistToken) userJson['token'] = '';
    final data = {
      'baseUrl': baseUrl,
      'user': userJson,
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

  /// 后端本机实例文件（backend-instance.json）：后端以本机模式
  /// （LGCT_LOCAL_BINDING=1）启动时写入随机端口与实例令牌。客户端据此发现
  /// 服务并在每个请求携带 X-ERP-Instance，替代写死的 127.0.0.1:8890，
  /// 防止本机其他进程抢占固定端口冒充后端截获登录口令（P2-05）。
  File get _instanceFile => File('${_dir.path}\\backend-instance.json');

  Future<({String baseUrl, String token})?> loadBackendInstance() async {
    try {
      if (!_instanceFile.existsSync()) return null;
      final json = jsonDecode(await _instanceFile.readAsString());
      if (json is! Map) return null;
      final port = json['port'];
      final token = (json['token'] ?? '').toString().trim();
      if (port is! int || port < 1 || port > 65535) return null;
      if (token.isEmpty || token.length > 128) return null;
      return (baseUrl: 'http://127.0.0.1:$port', token: token);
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
