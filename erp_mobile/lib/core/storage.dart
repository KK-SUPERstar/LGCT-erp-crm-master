import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// 本地存储：
/// - 服务器地址、记住我、用户资料 → SharedPreferences（非敏感）
/// - 登录 token → 系统钥匙串 / Android Keystore 加密（flutter_secure_storage）
///
/// token 权限很高，等同账号密码，明文放 SharedPreferences 在 root 或可备份的
/// 设备上能直接读出，因此单独加密保存；旧版本遗留的明文 token 会在首次启动时
/// 自动迁移到加密存储并删除明文。
class Storage {
  static const _kServerUrl = 'server_url';
  static const _kToken = 'auth_token';
  static const _kUser = 'auth_user';
  static const _kRemember = 'remember_me';

  static SharedPreferences? _prefs;
  static const FlutterSecureStorage _secure = FlutterSecureStorage();

  /// token 内存缓存：ApiClient 的请求拦截器需要同步读取
  static String _token = '';

  static Future<void> init() async {
    _prefs = await SharedPreferences.getInstance();

    // 一次性迁移：旧版本把 token 明文存在 SharedPreferences
    final legacy = _prefs!.getString(_kToken);
    if (legacy != null && legacy.isNotEmpty) {
      await _secure.write(key: _kToken, value: legacy);
      await _prefs!.remove(_kToken);
    }

    try {
      _token = await _secure.read(key: _kToken) ?? '';
    } catch (_) {
      // 密钥库异常（如系统升级后密钥失效）时按未登录处理，避免启动崩溃
      _token = '';
      try {
        await _secure.delete(key: _kToken);
      } catch (_) {}
    }
  }

  static SharedPreferences get _p {
    assert(_prefs != null, 'Storage.init() 必须先调用');
    return _prefs!;
  }

  static String get serverUrl => _p.getString(_kServerUrl) ?? '';
  static Future<void> setServerUrl(String v) =>
      _p.setString(_kServerUrl, v.trim().replaceAll(RegExp(r'/+$'), ''));

  static String get token => _token;
  static Future<void> setToken(String v) async {
    _token = v;
    await _secure.write(key: _kToken, value: v);
  }

  static String get userJson => _p.getString(_kUser) ?? '';
  static Future<void> setUser(String json) => _p.setString(_kUser, json);

  static bool get remember => _p.getBool(_kRemember) ?? false;
  static Future<void> setRemember(bool v) => _p.setBool(_kRemember, v);

  /// 退出登录/令牌失效时清理登录态（token 与用户资料一起清，避免残留）
  static Future<void> clearAuth() async {
    _token = '';
    try {
      await _secure.delete(key: _kToken);
    } catch (_) {}
    await _p.remove(_kUser);
    await _p.remove(_kToken); // 兼容旧版本遗留键
  }
}
