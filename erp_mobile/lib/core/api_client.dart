import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';

import 'storage.dart';

/// 业务请求失败时抛出的可展示异常
class ApiException implements Exception {
  final String message;
  ApiException(this.message);
  @override
  String toString() => message;
}

/// 把服务端英文/原始错误统一转成中文可读提示
String friendlyError(String msg) {
  final m = (msg ?? '').trim();
  if (m.isEmpty) return '操作失败，请稍后重试';
  // 已是中文直接返回
  if (RegExp(r'[\u4e00-\u9fff]').hasMatch(m)) return m;
  // Mongo 重复键（条码/名称等唯一字段）
  if (m.contains('E11000') || m.contains('duplicate key')) {
    final dup = RegExp(r'index: (\S+) dup key: \{ ([^:]+): "([^"]+)" \}').firstMatch(m);
    if (dup != null) {
      final field = dup.group(2) ?? '';
      final val = dup.group(3) ?? '';
      final label = field == 'barcode' ? '条码' : (field == 'name' ? '名称' : field);
      return '保存失败：「$label $val」已存在，请勿重复录入';
    }
    return '保存失败：数据已存在（重复），请检查后重试';
  }
  if (m.contains('Invalid sort value')) return '排序参数错误，请刷新后重试';
  if (m.contains('CastError') || m.contains('Cast to')) return '请求参数格式错误，请检查输入内容';
  if (m.contains('Validation failed') || m.contains('validation failed')) return '提交数据校验失败，请检查必填项与格式';
  if (m.toLowerCase().contains('token') && m.toLowerCase().contains('expired')) return '登录已过期，请重新登录';
  if (m.toLowerCase().contains('not found')) return '记录不存在或已被删除，请刷新后重试';
  if (m.toLowerCase().contains('insufficient') || m.toLowerCase().contains('out of stock') || m.toLowerCase().contains('stock')) {
    return '库存不足，无法完成操作';
  }
  if (m.toLowerCase().contains('forbidden') || m.toLowerCase().contains('permission')) return '没有权限执行此操作';
  return '操作失败，请稍后重试或检查输入';
}

/// 统一网络层：
/// - 服务器地址动态读取（登录页设置，存本地）
/// - 登录后自动带 Authorization: Bearer token
/// - 401 拦截：清除登录态并回调跳转登录页
/// - 网络/超时/解析失败全部转成中文可读错误
class ApiClient {
  static Dio? _dio;
  static String? baseUrl;
  static final ValueNotifier<bool> sessionExpired = ValueNotifier(false);

  static Dio get dio {
    if (_dio == null) {
      _dio = Dio(BaseOptions(
        connectTimeout: const Duration(seconds: 8),
        receiveTimeout: const Duration(seconds: 15),
        headers: {'Content-Type': 'application/json'},
      ));
      _dio!.interceptors.add(InterceptorsWrapper(
        onRequest: (options, handler) {
          final token = Storage.token;
          if (token.isNotEmpty) {
            options.headers['Authorization'] = 'Bearer $token';
          }
          handler.next(options);
        },
        onError: (e, handler) {
          // 401：令牌缺失/过期/已注销 → 清登录态，通知跳转登录页
          if (e.response?.statusCode == 401) {
            Storage.clearAuth();
            sessionExpired.value = true;
            handler.reject(
              DioException(
                requestOptions: e.requestOptions,
                response: e.response,
                type: DioExceptionType.badResponse,
                error: '登录已过期，请重新登录',
              ),
            );
            return;
          }
          handler.next(e);
        },
      ));
    }
    return _dio!;
  }

  /// 当前完整 API 前缀，如 http://192.168.1.4:8888/api/
  static String get apiBase {
    final srv = Storage.serverUrl;
    final base = srv.isNotEmpty ? srv : '';
    final suffix = base.endsWith('/') ? '' : '/';
    return '$base$suffix';
  }

  /// 组装请求 URL：{server}/api/{path}
  static String url(String path) => '${apiBase}api/$path';

  /// GET，返回服务端 JSON（Map 或 List）
  static Future<dynamic> get(String path, {Map<String, dynamic>? query}) async {
    try {
      final resp = await dio.get(url(path), queryParameters: query);
      return _parse(resp, path);
    } on DioException catch (e) {
      throw _toApiException(e);
    }
  }

  static Future<dynamic> post(String path, dynamic data) async {
    try {
      final resp = await dio.post(url(path), data: data);
      return _parse(resp, path);
    } on DioException catch (e) {
      throw _toApiException(e);
    }
  }

  static Future<dynamic> patch(String path, dynamic data) async {
    try {
      final resp = await dio.patch(url(path), data: data);
      return _parse(resp, path);
    } on DioException catch (e) {
      throw _toApiException(e);
    }
  }

  static Future<dynamic> delete(String path) async {
    try {
      final resp = await dio.delete(url(path));
      return _parse(resp, path);
    } on DioException catch (e) {
      throw _toApiException(e);
    }
  }

  static dynamic _parse(Response resp, String path) {
    final data = resp.data;
    if (data is Map<String, dynamic>) {
      final ok = data['success'];
      if (ok == false) {
        // 业务失败（如销售/采购逐行校验失败）：failures 存在或 result 为空 → 抛出中文提示
        final failures = data['failures'];
        final hasResult = data['result'] != null;
        if (failures is List && failures.isNotEmpty) {
          throw ApiException(friendlyError(data['message']?.toString() ?? '操作失败'));
        }
        if (!hasResult) {
          throw ApiException(friendlyError(data['message']?.toString() ?? '操作失败（$path）'));
        }
        // 有 result（如 listAll 空集合 success:false result:[]）→ 正常返回
      }
      return data;
    }
    if (data is List) return data;
    throw ApiException('服务器返回了无法解析的数据，请检查服务器地址是否正确');
  }

  static ApiException _toApiException(DioException e) {
    if (e.type == DioExceptionType.connectionTimeout ||
        e.type == DioExceptionType.receiveTimeout ||
        e.type == DioExceptionType.sendTimeout) {
      return ApiException('连接服务器超时，请检查服务器地址与网络');
    }
    if (e.type == DioExceptionType.connectionError) {
      return ApiException('无法连接服务器，请检查服务器地址与网络');
    }
    if (e.type == DioExceptionType.badResponse) {
      final status = e.response?.statusCode;
      if (status == 401) {
        // 拦截器已清登录态；这里给用户中文提示
        return ApiException(e.error is String && (e.error as String).isNotEmpty
            ? e.error as String
            : '登录已过期，请重新登录');
      }
      final msg = e.response?.data;
      String text;
      if (msg is Map && msg['message'] != null) {
        text = msg['message'].toString();
      } else {
        text = status == null ? '请求失败' : '服务器返回了无法解析的数据（$status），请检查服务器地址';
      }
      return ApiException(friendlyError(text));
    }
    if (e.error is ApiException) return e.error as ApiException;
    return ApiException('网络异常，请重试');
  }
}

/// 从服务端 JSON 解析分页数据
class PageData<T> {
  final List<T> list;
  final int page;
  final int pages;
  final int count;
  PageData({required this.list, required this.page, required this.pages, required this.count});
}
