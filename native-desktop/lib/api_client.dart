import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'models.dart';

class ApiException implements Exception {
  final String message;
  final int? status;

  ApiException(this.message, [this.status]);

  @override
  String toString() => message;
}

class ApiClient {
  ApiClient({String baseUrl = 'http://127.0.0.1:8890'})
    : _baseUrl = normalizeBaseUrl(baseUrl);

  String _baseUrl;
  String? token;
  final http.Client _client = http.Client();

  String get baseUrl => _baseUrl;

  set baseUrl(String value) {
    _baseUrl = normalizeBaseUrl(value);
  }

  static String normalizeBaseUrl(String raw) {
    var value = raw.trim();
    if (value.isEmpty) value = 'http://127.0.0.1:8890';
    if (!value.startsWith('http://') && !value.startsWith('https://')) {
      value = 'http://$value';
    }
    value = value.replaceAll(RegExp(r'/+$'), '');
    if (!value.endsWith('/api')) value = '$value/api';
    return value;
  }

  Uri _uri(String path, [Map<String, String>? query]) {
    final uri = Uri.parse('$_baseUrl/$path');
    if (query == null || query.isEmpty) return uri;
    return uri.replace(queryParameters: {...uri.queryParameters, ...query});
  }

  Map<String, String> get _headers => {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    if (token != null && token!.isNotEmpty) 'Authorization': 'Bearer $token',
  };

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Map<String, String>? query,
    Map<String, String>? headers,
    Duration timeout = const Duration(seconds: 20),
  }) async {
    late http.Response response;
    try {
      final uri = _uri(path, query);
      final request = http.Request(method, uri)
        ..headers.addAll({..._headers, ...?headers});
      if (body != null) request.body = jsonEncode(body);
      final streamed = await _client.send(request).timeout(timeout);
      response = await http.Response.fromStream(streamed);
    } on TimeoutException {
      throw ApiException('请求超时，请检查 ERP 服务是否运行');
    } catch (error) {
      throw ApiException('无法连接 ERP 服务：$error');
    }

    Map<String, dynamic> json;
    try {
      final decoded = jsonDecode(response.body);
      json = decoded is Map<String, dynamic> ? decoded : <String, dynamic>{};
    } catch (_) {
      throw ApiException(
        '服务返回了无法解析的内容（HTTP ${response.statusCode}）',
        response.statusCode,
      );
    }

    if (response.statusCode == 401) {
      throw ApiException('登录已过期，请重新登录', 401);
    }

    if (response.statusCode >= 400 || json['success'] == false) {
      throw ApiException(
        (json['message'] ?? '请求失败（HTTP ${response.statusCode}）').toString(),
        response.statusCode,
      );
    }
    return json;
  }

  /// 通用 GET：财务审核、定价、报表等轻量页面直接消费后端 JSON，避免为每个
  /// 只读聚合接口再造一套强类型模型。
  Future<Map<String, dynamic>> getJson(
    String path, {
    Map<String, String>? query,
    Duration timeout = const Duration(seconds: 20),
  }) {
    return _request('GET', path, query: query, timeout: timeout);
  }

  Future<Map<String, dynamic>> postJson(
    String path, {
    Map<String, dynamic>? body,
    Duration timeout = const Duration(seconds: 20),
  }) {
    return _request('POST', path, body: body, timeout: timeout);
  }

  Future<Map<String, dynamic>> patchJson(
    String path, {
    Map<String, dynamic>? body,
    Duration timeout = const Duration(seconds: 20),
  }) {
    return _request('PATCH', path, body: body, timeout: timeout);
  }

  Future<Map<String, dynamic>> deleteJson(
    String path, {
    Map<String, dynamic>? body,
    Duration timeout = const Duration(seconds: 20),
  }) {
    return _request('DELETE', path, body: body, timeout: timeout);
  }

  Future<AuthUser> login(
    String email,
    String password, {
    bool remember = true,
  }) async {
    final json = await _request(
      'POST',
      'login',
      body: {'email': email, 'password': password, 'remember': remember},
    );
    final user = AuthUser.fromJson(
      (json['result'] as Map).cast<String, dynamic>(),
    );
    token = user.token;
    return user;
  }

  Future<AuthUser> fetchMe() async {
    final json = await _request('GET', 'admin/me');
    return AuthUser.fromJson((json['result'] as Map).cast<String, dynamic>());
  }

  Future<List<StaffMember>> listStaff() async {
    final json = await _request('GET', 'admin/staff/list');
    final list = (json['result'] as List? ?? const []);
    return list
        .whereType<Map>()
        .map((item) => StaffMember.fromJson(item.cast<String, dynamic>()))
        .toList();
  }

  Future<String> createStaff({
    required String name,
    required String password,
    required String role,
    required String permissionMode,
    required List<String> permissions,
  }) async {
    final json = await _request(
      'POST',
      'admin/staff/create',
      body: {
        'name': name.trim(),
        'password': password,
        'role': role,
        'permissionMode': permissionMode,
        'permissions': permissions,
      },
    );
    return (json['message'] ?? '员工创建成功').toString();
  }

  Future<String> updateStaff({
    required String id,
    String? name,
    String? role,
    bool? enabled,
    String? permissionMode,
    List<String>? permissions,
  }) async {
    final payload = <String, dynamic>{};
    if (name != null) payload['name'] = name.trim();
    if (role != null) payload['role'] = role;
    if (enabled != null) payload['enabled'] = enabled;
    if (permissionMode != null) payload['permissionMode'] = permissionMode;
    if (permissions != null) payload['permissions'] = permissions;
    final json = await _request(
      'PATCH',
      'admin/staff/update/$id',
      body: payload,
    );
    return (json['message'] ?? '员工已更新').toString();
  }

  Future<String> resetStaffPassword({
    required String id,
    required String password,
  }) async {
    final json = await _request(
      'PATCH',
      'admin/staff/password/$id',
      body: {'password': password},
    );
    return (json['message'] ?? '密码已重置').toString();
  }

  Future<String> deleteStaff(String id) async {
    final json = await _request('DELETE', 'admin/staff/remove/$id');
    return (json['message'] ?? '员工已删除').toString();
  }

  Future<List<Product>> listProducts() async {
    final json = await _request(
      'GET',
      'product/list',
      query: {'page': '1', 'items': '1000'},
    );
    final list = (json['result'] as List? ?? const []);
    return list
        .whereType<Map>()
        .map((item) => Product.fromJson(item.cast<String, dynamic>()))
        .toList();
  }

  Future<(List<InventoryFlow>, PageData)> listFlows({
    required int page,
    required int size,
    String? type,
  }) async {
    final json = await _request(
      'GET',
      'inventory/list',
      query: {
        'page': '$page',
        'items': '$size',
        if (type != null && type != 'all') 'type': type,
      },
    );
    final list = (json['result'] as List? ?? const []);
    final flows = list
        .whereType<Map>()
        .map((item) => InventoryFlow.fromJson(item.cast<String, dynamic>()))
        .toList();
    return (
      flows,
      PageData.fromJson(
        (json['pagination'] as Map?)?.cast<String, dynamic>(),
        page,
        size,
      ),
    );
  }

  Future<void> createInventory({
    required String productId,
    required String type,
    required double quantity,
    required double unitCost,
    String note = '',
  }) async {
    await _request(
      'POST',
      'inventory/create',
      body: {
        'product': productId,
        'type': type,
        'quantity': quantity,
        'unitCost': unitCost,
        'note': note.trim(),
      },
    );
  }

  Future<String> createProduct({
    required String name,
    required String barcode,
    required String category,
    required String unit,
    required double minStock,
    required double costPrice,
    required double retailPrice,
    String description = '',
  }) async {
    final json = await _request(
      'POST',
      'product/create',
      body: {
        'name': name.trim(),
        'barcode': barcode.trim(),
        'category': category.trim(),
        'unit': unit.trim(),
        'minStock': minStock,
        'costPrice': costPrice,
        'retailPrice': retailPrice,
        'description': description.trim(),
      },
    );
    return (json['message'] ?? '商品创建成功').toString();
  }

  Future<String> updateProduct({
    required String id,
    required String name,
    required String barcode,
    required String category,
    required String unit,
    required double minStock,
    required double costPrice,
    required double retailPrice,
    String description = '',
  }) async {
    final json = await _request(
      'PATCH',
      'product/update/$id',
      body: {
        'name': name.trim(),
        'barcode': barcode.trim(),
        'category': category.trim(),
        'unit': unit.trim(),
        'minStock': minStock,
        'costPrice': costPrice,
        'retailPrice': retailPrice,
        'description': description.trim(),
      },
    );
    return (json['message'] ?? '商品已保存').toString();
  }

  Future<void> deleteProduct(String id) async {
    await _request('DELETE', 'product/delete/$id');
  }

  Future<List<Supplier>> listSuppliers() async {
    final json = await _request('GET', 'supplier/listAll');
    final list = (json['result'] as List? ?? const []);
    return list
        .whereType<Map>()
        .map((item) => Supplier.fromJson(item.cast<String, dynamic>()))
        .toList();
  }

  Future<(List<Purchase>, PageData)> listPurchases({
    required int page,
    required int size,
    String status = 'all',
    String? auditStatus,
    String? supplier,
    String query = '',
  }) async {
    final json = await _request(
      'GET',
      'purchase/list',
      query: {
        'page': '$page',
        'items': '$size',
        if (status != 'all') 'status': status,
        if (auditStatus != null && auditStatus.isNotEmpty)
          'auditStatus': auditStatus,
        if (supplier != null && supplier.isNotEmpty) 'supplier': supplier,
        if (query.trim().isNotEmpty) 'q': query.trim(),
      },
    );
    final list = (json['result'] as List? ?? const []);
    final rows = list
        .whereType<Map>()
        .map((item) => Purchase.fromJson(item.cast<String, dynamic>()))
        .toList();
    return (
      rows,
      PageData.fromJson(
        (json['pagination'] as Map?)?.cast<String, dynamic>(),
        page,
        size,
      ),
    );
  }

  Future<PurchaseStats> purchaseStats() async {
    final json = await _request('GET', 'purchase/analytics');
    return PurchaseStats.fromAnalytics(
      (json['result'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
  }

  Future<String> createPurchase({
    required String supplier,
    required List<Map<String, dynamic>> items,
    String note = '',
  }) async {
    final json = await _request(
      'POST',
      'purchase/create',
      body: {'supplier': supplier, 'items': items, 'note': note.trim()},
    );
    return (json['message'] ?? '采购单创建成功').toString();
  }

  Future<String> auditPurchase({
    required String id,
    required String status,
    String note = '',
  }) async {
    final json = await _request(
      'PATCH',
      'purchase/audit/$id',
      body: {'status': status, 'note': note.trim()},
    );
    return (json['message'] ?? '采购单已审核').toString();
  }

  Future<String> receivePurchase(String id) async {
    final json = await _request('PATCH', 'purchase/receive/$id');
    return (json['message'] ?? '已确认收货').toString();
  }

  Future<String> deletePurchase(String id) async {
    final json = await _request('DELETE', 'purchase/delete/$id');
    return (json['message'] ?? '采购单已删除').toString();
  }

  Future<List<Client>> listClients() async {
    final json = await _request('GET', 'client/listAll');
    final list = (json['result'] as List? ?? const []);
    return list
        .whereType<Map>()
        .map((item) => Client.fromJson(item.cast<String, dynamic>()))
        .toList();
  }

  Future<(List<Sale>, PageData)> listSales({
    required int page,
    required int size,
    String status = 'all',
    String? priceAuditStatus,
    String? deliveryStatus,
    String? client,
    String query = '',
  }) async {
    final json = await _request(
      'GET',
      'sale/list',
      query: {
        'page': '$page',
        'items': '$size',
        if (status != 'all') 'status': status,
        if (priceAuditStatus != null && priceAuditStatus.isNotEmpty)
          'priceAuditStatus': priceAuditStatus,
        if (deliveryStatus != null && deliveryStatus.isNotEmpty)
          'deliveryStatus': deliveryStatus,
        if (client != null && client.isNotEmpty) 'client': client,
        if (query.trim().isNotEmpty) 'q': query.trim(),
      },
    );
    final list = (json['result'] as List? ?? const []);
    final rows = list
        .whereType<Map>()
        .map((item) => Sale.fromJson(item.cast<String, dynamic>()))
        .toList();
    return (
      rows,
      PageData.fromJson(
        (json['pagination'] as Map?)?.cast<String, dynamic>(),
        page,
        size,
      ),
    );
  }

  Future<SaleStats> saleStats({bool includeReceivables = false}) async {
    final analyticsJson = await _request('GET', 'sale/analytics');
    final deliveriesJson = await _request('GET', 'sale/deliveryList');
    final receivablesJson = includeReceivables
        ? await _request('GET', 'sale/receivables')
        : <String, dynamic>{'result': const []};
    final analytics =
        (analyticsJson['result'] as Map?)?.cast<String, dynamic>() ?? const {};
    final deliveries = deliveriesJson['result'] as List? ?? const [];
    final receivables = receivablesJson['result'] as List? ?? const [];
    return SaleStats.fromApi(analytics, deliveries, receivables);
  }

  Future<String> createSale({
    required String client,
    required List<Map<String, dynamic>> items,
    String note = '',
  }) async {
    final json = await _request(
      'POST',
      'sale/create',
      body: {'client': client, 'items': items, 'note': note.trim()},
    );
    return (json['message'] ?? '销售单创建成功').toString();
  }

  Future<String> auditSalePrice({
    required String id,
    required String status,
    String note = '',
  }) async {
    final json = await _request(
      'PATCH',
      'sale/priceAudit/$id',
      body: {'status': status, 'note': note.trim()},
    );
    return (json['message'] ?? '销售单价格审核完成').toString();
  }

  Future<String> confirmSaleDelivery(String id) async {
    final json = await _request('PATCH', 'sale/delivery/$id');
    return (json['message'] ?? '出库确认成功').toString();
  }

  Future<String> deleteSale(String id) async {
    final json = await _request('DELETE', 'sale/delete/$id');
    return (json['message'] ?? '销售单已删除').toString();
  }

  Future<FinanceStats> financeStats() async {
    final json = await _request('GET', 'finance/analytics');
    return FinanceStats.fromJson(
      (json['result'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
  }

  Future<List<ReceivableDoc>> listReceivables() async {
    final json = await _request('GET', 'sale/receivables');
    final list = (json['result'] as List? ?? const []);
    return list
        .whereType<Map>()
        .map((item) => ReceivableDoc.fromJson(item.cast<String, dynamic>()))
        .toList();
  }

  Future<List<PayableDoc>> listPayables() async {
    final json = await _request('GET', 'purchase/payables');
    final list = (json['result'] as List? ?? const []);
    return list
        .whereType<Map>()
        .map((item) => PayableDoc.fromJson(item.cast<String, dynamic>()))
        .toList();
  }

  Future<String> confirmReceivable(
    ReceivableDoc doc, {
    required String status,
    String note = '',
  }) async {
    final json = await _request(
      'PATCH',
      'sale/receivable/${doc.id}',
      body: {
        if (status == 'confirmed') 'action': 'confirm' else 'status': status,
        'note': note.trim(),
      },
    );
    return (json['message'] ?? '应收状态已更新').toString();
  }

  Future<String> createReceipt({
    required ReceivableDoc doc,
    required double amount,
    String ref = '',
    String note = '',
  }) async {
    final json = await _request(
      'POST',
      'payment/create',
      body: {
        if (doc.isInvoice) 'invoice': doc.id else 'sale': doc.id,
        if (doc.partyId.isNotEmpty) 'client': doc.partyId,
        'amount': amount,
        'ref': ref.trim(),
        'description': note.trim(),
      },
    );
    return (json['message'] ?? '收款登记成功').toString();
  }

  Future<String> createPayment({
    required PayableDoc doc,
    required double amount,
    String method = '',
    String ref = '',
    String note = '',
  }) async {
    final json = await _request(
      'POST',
      'paymentout/create',
      body: {
        'purchase': doc.id,
        if (doc.supplierId.isNotEmpty) 'supplier': doc.supplierId,
        if (doc.supplierName.isNotEmpty) 'payToName': doc.supplierName,
        'amount': amount,
        'method': method.trim(),
        'ref': ref.trim(),
        'description': note.trim(),
      },
    );
    return (json['message'] ?? '付款登记成功').toString();
  }

  Future<({String token, int expiresIn})> verifyBackupPassword(
    String password,
  ) async {
    final json = await _request(
      'POST',
      'backup/verify',
      body: {'password': password},
    );
    final result =
        (json['result'] as Map?)?.cast<String, dynamic>() ?? const {};
    return (
      token: (result['token'] ?? '').toString(),
      expiresIn: (result['expiresIn'] as num?)?.toInt() ?? 600,
    );
  }

  Map<String, String> _backupHeaders(String token) => {
    'x-backup-verify': token,
  };

  Future<BackupConfig> getBackupConfig(String token) async {
    final json = await _request(
      'GET',
      'backup/config',
      headers: _backupHeaders(token),
    );
    return BackupConfig.fromJson(
      (json['result'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
  }

  Future<BackupConfig> saveBackupConfig(
    String token,
    Map<String, dynamic> config,
  ) async {
    final json = await _request(
      'PUT',
      'backup/config',
      headers: _backupHeaders(token),
      body: config,
    );
    return BackupConfig.fromJson(
      (json['result'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
  }

  Future<BackupTestResult> testBackupConnection(
    String token, {
    required String scope,
    required Map<String, dynamic> source,
    required Map<String, dynamic> target,
  }) async {
    final json = await _request(
      'POST',
      'backup/test',
      headers: _backupHeaders(token),
      body: {'scope': scope, 'source': source, 'target': target},
      timeout: const Duration(seconds: 45),
    );
    return BackupTestResult.fromJson(
      (json['result'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
  }

  Future<BackupRunResult> runBackupNow(String token) async {
    final json = await _request(
      'POST',
      'backup/run',
      headers: _backupHeaders(token),
      timeout: const Duration(minutes: 11),
    );
    return BackupRunResult.fromJson(
      (json['result'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
  }

  Future<List<BackupRecord>> listBackupRecords(
    String token, {
    int limit = 20,
  }) async {
    final json = await _request(
      'GET',
      'backup/records',
      headers: _backupHeaders(token),
      query: {'limit': '$limit'},
    );
    final list = (json['result'] as List? ?? const []);
    return list
        .whereType<Map>()
        .map((item) => BackupRecord.fromJson(item.cast<String, dynamic>()))
        .toList();
  }

  void dispose() {
    _client.close();
  }
}
