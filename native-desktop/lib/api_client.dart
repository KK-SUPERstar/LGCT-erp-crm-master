import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'models.dart';

class ApiException implements Exception {
  final String message;
  final int? status;

  ApiException(this.message, [this.status]);

  @override
  String toString() => message;
}

/// 后端 `POST /api/storage/presign` 的返回结构。
class PresignedStorageUrl {
  const PresignedStorageUrl({
    required this.url,
    required this.method,
    required this.key,
    required this.expiresIn,
    this.bucket = '',
    this.variant = 'original',
    this.process = '',
    this.expiresAt,
  });

  final String url;
  final String method;
  final String key;
  final int expiresIn;
  final String bucket;
  final String variant;
  final String process;
  final DateTime? expiresAt;

  factory PresignedStorageUrl.fromApi(Map<String, dynamic> json) {
    final raw = (json['result'] as Map?)?.cast<String, dynamic>() ?? json;
    return PresignedStorageUrl(
      url: (raw['url'] ?? '').toString(),
      method: (raw['method'] ?? '').toString(),
      key: (raw['key'] ?? '').toString(),
      bucket: (raw['bucket'] ?? '').toString(),
      variant: (raw['variant'] ?? 'original').toString(),
      process: (raw['process'] ?? '').toString(),
      expiresIn: (raw['expiresIn'] as num?)?.toInt() ?? 0,
      expiresAt: DateTime.tryParse((raw['expiresAt'] ?? '').toString()),
    );
  }
}

/// 本机实例发现回调：返回 backend-instance.json 解析出的服务地址与实例令牌；
/// 由 AppController 注入，连接失败或令牌被拒时重读一次以适配后端重启。
typedef InstanceResolver = Future<({String baseUrl, String token})?> Function();

class ApiClient {
  ApiClient({String baseUrl = '', this.instanceToken, this.resolveInstance})
    : _baseUrl = normalizeBaseUrl(baseUrl);

  String _baseUrl;
  String? token;

  /// 本机部署（LGCT_LOCAL_BINDING=1）下后端要求的实例令牌；远程部署为 null。
  String? instanceToken;

  InstanceResolver? resolveInstance;

  final http.Client _client = http.Client();

  /// 商品缩略图缓存命名空间使用的固定存储桶；实际签名响应仍以后端 bucket 为准。
  static const String storageBucket = 'myerp-lgct';

  String get baseUrl => _baseUrl;

  set baseUrl(String value) {
    _baseUrl = normalizeBaseUrl(value);
  }

  /// 地址是否指向本机回环（兼容带/不带协议头、带端口的写法）。
  static bool _isLoopbackReference(String raw) {
    var v = raw.trim();
    final idx = v.indexOf('://');
    if (idx >= 0) v = v.substring(idx + 3);
    v = v.split('/').first;
    final host = (v.contains(':') ? v.substring(0, v.indexOf(':')) : v).toLowerCase();
    return host == '127.0.0.1' || host == 'localhost' || host == '::1' || host == '[::1]';
  }

  static String normalizeBaseUrl(String raw) {
    var value = raw.trim();
    // 不再兜底写死的 127.0.0.1:8890：本机服务端口由后端启动时随机分配并
    // 写入 backend-instance.json，由 AppController 解析后注入（P2-05）。
    if (value.isEmpty) return '';
    final loopback = _isLoopbackReference(value);
    if (!value.startsWith('http://') && !value.startsWith('https://')) {
      // C-01：不带协议头时，本机地址补 http（由实例令牌保护），
      // 公网地址一律按 https——绝大多数用户手输域名不会写协议头。
      final scheme = loopback ? 'http' : 'https';
      value = '$scheme://$value';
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
    if (instanceToken != null && instanceToken!.isNotEmpty)
      'X-ERP-Instance': instanceToken!,
    if (token != null && token!.isNotEmpty) 'Authorization': 'Bearer $token',
  };

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Map<String, String>? query,
    Map<String, String>? headers,
    Duration timeout = const Duration(seconds: 20),
    bool allowRebind = true,
  }) async {
    if (_baseUrl.isEmpty && !(allowRebind && await _rebindInstance())) {
      throw ApiException('未发现本机 ERP 服务：请运行 scripts\\start-desktop-backend.cmd 以安全模式启动后端，或在「服务器设置」填写 https 地址');
    }
    if (_baseUrl.startsWith('http://') && !_isLoopbackReference(_baseUrl)) {
      // C-01：明文 http 到非本机地址会把登录口令暴露给链路攻击者（中间人/DNS 劫持）
      throw ApiException('服务器地址必须使用 https://（明文 http 会把登录口令暴露给链路攻击者），请在「服务器设置」中修改');
    }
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
      // 连接失败：后端可能已重启并换到新的随机端口，重读本机实例文件后重试一次
      if (allowRebind && await _rebindInstance()) {
        return _request(
          method,
          path,
          body: body,
          query: query,
          headers: headers,
          timeout: timeout,
          allowRebind: false,
        );
      }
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

    // 实例令牌被拒（后端重启换令牌）：重新发现后重试一次，期间不重发登录口令
    if (response.statusCode == 403 &&
        json['code'] == 'instance_mismatch' &&
        allowRebind &&
        await _rebindInstance()) {
      return _request(
        method,
        path,
        body: body,
        query: query,
        headers: headers,
        timeout: timeout,
        allowRebind: false,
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

  /// 重读本机实例文件；端口或令牌有变化时返回 true，调用方据此整体重试一次。
  Future<bool> _rebindInstance() async {
    final resolver = resolveInstance;
    if (resolver == null) return false;
    try {
      final instance = await resolver();
      if (instance == null) return false;
      final nextBase = normalizeBaseUrl(instance.baseUrl);
      if (nextBase == _baseUrl && instance.token == instanceToken) return false;
      _baseUrl = nextBase;
      instanceToken = instance.token;
      return true;
    } catch (_) {
      return false;
    }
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
    String? image,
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
        if (image != null) 'image': image.trim(),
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
    String? image,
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
        if (image != null) 'image': image.trim(),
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

  /// 取得 TOS 预签名 URL。上传使用 PUT，预览使用 GET。
  /// variant=thumbnail 时由后端加入固定的 256×256 WebP 图片处理规格。
  Future<PresignedStorageUrl> presignStorage({
    required String method,
    required String key,
    String variant = 'original',
  }) async {
    final json = await _request(
      'POST',
      'storage/presign',
      body: {'method': method.toUpperCase(), 'key': key, 'variant': variant},
      timeout: const Duration(seconds: 30),
    );
    return PresignedStorageUrl.fromApi(json);
  }

  /// 从预签名 URL 下载图片/文件。签名 URL 已包含授权，不附带业务登录 Token。
  Future<Uint8List> downloadFromUrl(String url) async {
    late http.Response response;
    try {
      response = await _client
          .get(Uri.parse(url))
          .timeout(const Duration(seconds: 60));
    } on TimeoutException {
      throw ApiException('图片下载超时，请检查网络后重试');
    } catch (error) {
      if (error is ApiException) rethrow;
      throw ApiException('图片下载失败：$error');
    }

    if (response.statusCode == 403) {
      throw ApiException('图片签名已失效或权限不足（HTTP 403）', 403);
    }
    if (response.statusCode == 404) {
      throw ApiException('云端图片不存在（HTTP 404）', 404);
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw ApiException('图片下载失败（HTTP ${response.statusCode}）', response.statusCode);
    }
    if (response.bodyBytes.isEmpty) {
      throw ApiException('图片下载结果为空');
    }
    return response.bodyBytes;
  }

  /// 客户端直传 TOS：刻意不设置 Content-Type，也不携带业务登录 Token。
  /// 预签名 URL 本身已经包含授权信息，后端不代理文件流量。
  Future<void> uploadToPresignedUrl({
    required String url,
    required List<int> bytes,
  }) async {
    late http.Response response;
    try {
      final request = http.Request('PUT', Uri.parse(url))..bodyBytes = bytes;
      final streamed = await _client
          .send(request)
          .timeout(const Duration(minutes: 5));
      response = await http.Response.fromStream(streamed);
    } on TimeoutException {
      throw ApiException('文件上传超时，请检查网络后重试');
    } catch (error) {
      if (error is ApiException) rethrow;
      throw ApiException('文件上传失败：$error');
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw ApiException('文件上传失败（HTTP ${response.statusCode}）');
    }
  }

  Future<String> createInvoice({
    required String client,
    required List<Map<String, dynamic>> items,
    required double taxRate,
    required double discount,
    required String date,
    String? expiredDate,
    required List<Map<String, dynamic>> files,
  }) async {
    final json = await _request(
      'POST',
      'invoice/create',
      body: {
        'client': client,
        'items': items,
        'taxRate': taxRate,
        'discount': discount,
        'date': date,
        if (expiredDate != null && expiredDate.isNotEmpty)
          'expiredDate': expiredDate,
        'files': files,
      },
      timeout: const Duration(seconds: 30),
    );
    return (json['message'] ?? '发票创建成功').toString();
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
