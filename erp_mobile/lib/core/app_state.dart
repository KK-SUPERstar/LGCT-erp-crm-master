import 'dart:convert';

import 'package:flutter/foundation.dart';

import 'storage.dart';

/// 当前登录用户信息（登录接口 result 字段）
///
/// 权限口径（与后端 `backend/src/utils/permissions.js` 一致）：
/// - 服务端登录时已按「owner 全量 / 自定义 permissions / 角色默认」算出 `modules`
/// - App 只认 `modules`；老后端没返回 `modules` 时，才退回 permissions / 角色默认
/// 这样界面可见范围与接口 403 判断永远同源。
class AppUser {
  final String id;
  final String name;
  final String email;
  final String role;
  final List<String> permissions;
  final List<String> modules;
  final String token;

  AppUser({
    required this.id,
    required this.name,
    required this.email,
    required this.role,
    required this.permissions,
    this.modules = const [],
    required this.token,
  });

  factory AppUser.fromJson(Map<String, dynamic> json) {
    final rawRole = json['role'];
    final perms = json['permissions'];
    final mods = json['modules'];
    return AppUser(
      id: json['_id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      email: json['email']?.toString() ?? '',
      role: rawRole is List ? rawRole.join(',') : rawRole?.toString() ?? '',
      permissions: perms is List ? perms.map((e) => e.toString()).toList() : const [],
      modules: mods is List ? mods.map((e) => e.toString()).toList() : const [],
      token: json['token']?.toString() ?? '',
    );
  }

  /// 落本地资料时**不含 token**：token 单独走加密存储，
  /// 避免用户资料 JSON 里再留一份明文凭证
  Map<String, dynamic> toJson() => {
        '_id': id,
        'name': name,
        'email': email,
        'role': role,
        'permissions': permissions,
        'modules': modules,
      };

  AppUser withToken(String v) => AppUser(
        id: id,
        name: name,
        email: email,
        role: role,
        permissions: permissions,
        modules: modules,
        token: v,
      );

  /// 角色默认权限（与后端 ROLE_DEFAULT、Web 导航一致），
  /// 仅在老后端没返回 modules 时作为兜底
  static const Map<String, List<String>> roleDefaults = {
    'finance': ['dashboard', 'finance', 'sale'],
    'warehouse': ['dashboard', 'product', 'inventory', 'purchase'],
    'business': ['dashboard', 'customer', 'invoice', 'sale'],
  };

  /// 生效的模块权限列表
  List<String> get effectiveModules {
    if (modules.isNotEmpty) return modules;
    if (permissions.isNotEmpty) return permissions;
    return roleDefaults[role] ?? const <String>[];
  }

  /// 是否拥有某模块权限（owner 全权限）
  bool can(String perm) {
    if (isOwner) return true;
    return effectiveModules.contains(perm);
  }

  /// 是否为管理员（owner）账号：员工管理仅管理员可用
  bool get isOwner => role == 'owner' || permissions.contains('owner');
}

/// 全局登录状态（ChangeNotifier 由 Provider 注入）
class AppState extends ChangeNotifier {
  bool _loggedIn = false;
  AppUser? _user;

  bool get loggedIn => _loggedIn;
  AppUser? get user => _user;

  /// 启动时从本地恢复登录态
  Future<void> restore() async {
    final json = Storage.userJson;
    if (json.isNotEmpty) {
      try {
        final u = AppUser.fromJson(jsonDecode(json));
        final token = Storage.token;
        if (token.isNotEmpty) {
          _user = u.withToken(token);
          _loggedIn = true;
        }
      } catch (_) {}
    }
    notifyListeners();
  }

  Future<void> login(AppUser user, {required bool remember}) async {
    _user = user;
    _loggedIn = true;
    await Storage.setToken(user.token);
    await Storage.setUser(jsonEncode(user.toJson()));
    await Storage.setRemember(remember);
    notifyListeners();
  }

  Future<void> logout() async {
    _user = null;
    _loggedIn = false;
    await Storage.clearAuth();
    notifyListeners();
  }
}
