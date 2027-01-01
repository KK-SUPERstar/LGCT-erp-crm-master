import 'package:flutter_test/flutter_test.dart';

import 'package:lgct_erp_native/api_client.dart';

void main() {
  group('normalizeBaseUrl 协议头策略（C-01）', () {
    test('不带协议头的公网域名默认 https', () {
      expect(
        ApiClient.normalizeBaseUrl('erp.example.com'),
        'https://erp.example.com/api',
      );
    });

    test('不带协议头的本机地址默认 http（由实例令牌保护）', () {
      expect(ApiClient.normalizeBaseUrl('127.0.0.1:8890'), 'http://127.0.0.1:8890/api');
      expect(ApiClient.normalizeBaseUrl('localhost:3000'), 'http://localhost:3000/api');
    });

    test('显式协议头保持不变并补 /api', () {
      expect(
        ApiClient.normalizeBaseUrl('https://erp.example.com'),
        'https://erp.example.com/api',
      );
      expect(
        ApiClient.normalizeBaseUrl('http://127.0.0.1:8890'),
        'http://127.0.0.1:8890/api',
      );
    });

    test('尾斜杠与已有 /api 不重复拼接', () {
      expect(
        ApiClient.normalizeBaseUrl('https://erp.example.com/'),
        'https://erp.example.com/api',
      );
      expect(
        ApiClient.normalizeBaseUrl('https://erp.example.com/api/'),
        'https://erp.example.com/api',
      );
    });

    test('空串返回空串（由调用方报「未发现本机服务」）', () {
      expect(ApiClient.normalizeBaseUrl(''), '');
    });
  });
}
