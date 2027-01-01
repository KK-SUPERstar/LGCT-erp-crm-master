import 'package:flutter/foundation.dart';

import 'api_client.dart';
import 'format.dart';
import 'models.dart';
import 'session_store.dart';

enum AppPhase { booting, signedOut, signedIn }

class AppController extends ChangeNotifier {
  AppController({ApiClient? api, SessionStore? store})
    : api = api ?? ApiClient(),
      store = store ?? SessionStore() {
    this.api.resolveInstance = _resolveInstance;
  }

  final ApiClient api;
  final SessionStore store;

  AppPhase phase = AppPhase.booting;
  AuthUser? user;
  String? authError;
  String? error;

  List<Product> products = const [];
  List<InventoryFlow> flows = const [];
  List<Purchase> purchases = const [];
  List<Supplier> suppliers = const [];
  List<Sale> sales = const [];
  List<Client> clients = const [];
  List<ReceivableDoc> receivables = const [];
  List<PayableDoc> payables = const [];
  List<StaffMember> staff = const [];
  PurchaseStats purchaseStats = const PurchaseStats.empty();
  SaleStats saleStats = const SaleStats.empty();
  FinanceStats financeStats = const FinanceStats.empty();
  PageData flowPage = const PageData(page: 1, count: 0, size: 10);
  PageData purchasePage = const PageData(page: 1, count: 0, size: 10);
  PageData salePage = const PageData(page: 1, count: 0, size: 10);
  String flowType = 'all';
  String purchaseFilter = 'all';
  String purchaseSupplier = '';
  String purchaseQuery = '';
  String saleFilter = 'all';
  String saleClient = '';
  String saleQuery = '';
  bool loading = false;
  bool flowLoading = false;
  bool purchaseLoading = false;
  bool saleLoading = false;
  bool financeLoading = false;
  bool staffLoading = false;
  String? staffError;
  String? lastUpdated;

  int _flowRequest = 0;
  int _purchaseRequest = 0;
  int _saleRequest = 0;

  Map<String, Product> get productIndex => {
    for (final product in products) product.id: product,
  };

  double get totalStock =>
      products.fold(0, (sum, product) => sum + product.stock);

  double get totalValue =>
      products.fold(0, (sum, product) => sum + product.stockValue);

  int get lowStockCount =>
      products.where((product) => product.isLowStock).length;

  int get totalPages => flowPage.totalPages;

  Future<void> bootstrap() async {
    final saved = await store.load();
    final instance = await store.loadBackendInstance();
    // 连接目标解析：本机实例文件（后端启动时写入，端口随机 + 实例令牌）优先，
    // 避免写死的 127.0.0.1:8890 被本机其他进程抢占冒充（P2-05）。仅在会话
    // 本身指向本机（或尚无会话）时切换，避免把远程部署的会话令牌发给本机实例。
    if (instance != null && (saved == null || _isLoopbackUrl(saved.baseUrl))) {
      api.baseUrl = instance.baseUrl;
      api.instanceToken = instance.token;
    } else if (saved != null && !_isLoopbackUrl(saved.baseUrl)) {
      // 远程会话：按会话里保存的地址连接
      api.baseUrl = saved.baseUrl;
      api.instanceToken = null;
    } else {
      final rememberedUrl = await store.loadBaseUrl();
      // R-02：本机回环地址必须有实例文件背书，否则不回落——
      // 明文 8890 被本机其他进程顶替时，回落路径会把登录口令送出去
      if (rememberedUrl != null && !_isLoopbackUrl(rememberedUrl)) {
        api.baseUrl = rememberedUrl;
      }
      api.instanceToken = null;
    }
    if (saved == null) {
      phase = AppPhase.signedOut;
      notifyListeners();
      return;
    }
    api.token = saved.user.token;
    user = saved.user;
    final identityOk = await _refreshIdentity();
    if (!identityOk && phase == AppPhase.signedOut) return;
    phase = AppPhase.signedIn;
    notifyListeners();
    await refresh(silent: true);
  }

  /// 登录目标解析：本机回环地址一律以 backend-instance.json 为准
  /// （端口随机 + 实例令牌，P2-05）；非回环地址视为远程部署，直接使用输入值。
  Future<void> _applyServerTarget(String serverUrl) async {
    final instance = await store.loadBackendInstance();
    if (instance != null && _isLoopbackUrl(serverUrl)) {
      api.baseUrl = instance.baseUrl;
      api.instanceToken = instance.token;
      return;
    }
    if (_isLoopbackUrl(serverUrl)) {
      // R-02：回环目标没有实例文件背书时不发送任何请求——
      // 这条路径正是明文口令被本机假后端截获的入口（探针已实测 CAPTURED）
      throw ApiException(
        '未发现本机 ERP 服务：请运行 scripts\\start-desktop-backend.cmd 以安全模式启动后端，或在服务器设置填写 https 地址');
    }
    api.baseUrl = serverUrl;
    api.instanceToken = null;
  }

  Future<({String baseUrl, String token})?> _resolveInstance() =>
      store.loadBackendInstance();

  bool _isLoopbackUrl(String value) {
    final raw = value.trim();
    if (raw.isEmpty) return true;
    final host = Uri.tryParse(raw)?.host ?? '';
    return host == '127.0.0.1' || host == 'localhost' || host == '::1';
  }

  Future<bool> login({
    required String email,
    required String password,
    required String serverUrl,
    bool remember = true,
  }) async {
    authError = null;
    loading = true;
    notifyListeners();
    try {
      await _applyServerTarget(serverUrl);
      api.token = null;
      final logged = await api.login(
        email.trim(),
        password,
        remember: remember,
      );
      user = logged;
      await store.save(api.baseUrl, logged);
      phase = AppPhase.signedIn;
      await refresh();
      return true;
    } on ApiException catch (e) {
      authError = e.message;
      return false;
    } catch (e) {
      authError = '登录失败：$e';
      return false;
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> logout() async {
    api.token = null;
    user = null;
    products = const [];
    flows = const [];
    purchases = const [];
    suppliers = const [];
    sales = const [];
    clients = const [];
    receivables = const [];
    payables = const [];
    staff = const [];
    staffError = null;
    purchaseStats = const PurchaseStats.empty();
    saleStats = const SaleStats.empty();
    financeStats = const FinanceStats.empty();
    flowPage = const PageData(page: 1, count: 0, size: 10);
    purchasePage = const PageData(page: 1, count: 0, size: 10);
    salePage = const PageData(page: 1, count: 0, size: 10);
    purchaseFilter = 'all';
    purchaseSupplier = '';
    purchaseQuery = '';
    saleFilter = 'all';
    saleClient = '';
    saleQuery = '';
    phase = AppPhase.signedOut;
    error = null;
    authError = null;
    await store.clear();
    notifyListeners();
  }

  Future<void> refresh({bool silent = false}) async {
    if (!silent) {
      loading = true;
      error = null;
      notifyListeners();
    }
    try {
      final identityOk = await _refreshIdentity();
      if (!identityOk && phase == AppPhase.signedOut) return;

      final canProduct = hasModule('product');
      final canInventory = hasModule('inventory');
      // 仓库管理包含采购入库单与销售出库单，需要读取采购/销售单据与商品目录。
      final canPurchase = hasModule('purchase') || canInventory;
      final canSale = hasModule('sale') || canInventory;
      final canCustomer = hasModule('customer');
      final canFinance = hasModule('finance');
      final canInvoice = hasModule('invoice');
      // 销售开单、采购建单与仓库盘点都需要读取商品目录；商品维护写操作仍单独控制。
      final canReadProducts = canProduct || canSale || canPurchase;

      products = canReadProducts ? await api.listProducts() : const [];
      if (canInventory) {
        final flowResult = await api.listFlows(
          page: 1,
          size: flowPage.size,
          type: flowType,
        );
        flows = flowResult.$1;
        flowPage = flowResult.$2;
      } else {
        flows = const [];
        flowPage = const PageData(page: 1, count: 0, size: 10);
      }
      if (canPurchase) {
        final purchaseResult = await api.listPurchases(
          page: purchasePage.page,
          size: purchasePage.size,
          status: _purchaseStatus,
          auditStatus: _purchaseAudit,
          supplier: purchaseSupplier,
          query: purchaseQuery,
        );
        purchases = purchaseResult.$1;
        purchasePage = purchaseResult.$2;
        purchaseStats = await api.purchaseStats();
        suppliers = await api.listSuppliers();
      } else {
        purchases = const [];
        suppliers = const [];
        purchasePage = const PageData(page: 1, count: 0, size: 10);
        purchaseStats = const PurchaseStats.empty();
      }
      if (canSale) {
        final saleResult = await api.listSales(
          page: salePage.page,
          size: salePage.size,
          status: _saleStatus,
          priceAuditStatus: _salePriceAudit,
          deliveryStatus: _saleDelivery,
          client: saleClient,
          query: saleQuery,
        );
        sales = saleResult.$1;
        salePage = saleResult.$2;
        saleStats = await api.saleStats(includeReceivables: canFinance);
      } else {
        sales = const [];
        salePage = const PageData(page: 1, count: 0, size: 10);
        saleStats = const SaleStats.empty();
      }
      if (canCustomer) {
        clients = await api.listClients();
      } else if (canInvoice) {
        // 发票开单需要客户下拉，但客户实体本身仍属于 customer 模块；
        // 没有客户权限时允许读取失败，避免因此阻断整个工作台。
        try {
          clients = await api.listClients();
        } on ApiException catch (e) {
          if (e.status == 401) rethrow;
          clients = const [];
        }
      } else {
        clients = const [];
      }
      if (canFinance) {
        receivables = await api.listReceivables();
        payables = await api.listPayables();
        financeStats = await api.financeStats();
      } else {
        receivables = const [];
        payables = const [];
        financeStats = const FinanceStats.empty();
      }
      lastUpdated = DateTime.now().toString().substring(0, 16);
      error = null;
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        authError = '登录已过期，请重新登录';
        return;
      }
      error = e.message;
    } catch (e) {
      error = '加载失败：$e';
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  /// 财务审核/调价后刷新台账与统计，不再触发整站所有模块加载。
  Future<void> refreshFinanceSummary() async {
    if (!hasModule('finance')) return;
    try {
      receivables = await api.listReceivables();
      payables = await api.listPayables();
      financeStats = await api.financeStats();
      lastUpdated = DateTime.now().toString().substring(0, 16);
      notifyListeners();
    } catch (_) {
      // 财务板块本身已经提示操作结果，汇总刷新失败不打断当前审核页。
    }
  }

  Future<bool> _refreshIdentity() async {
    if (user == null || api.token == null) return false;
    try {
      final me = await api.fetchMe();
      user = me.copyWith(
        name: me.name.isEmpty ? user!.name : me.name,
        token: user!.token,
      );
      await store.save(api.baseUrl, user!);
      return true;
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        authError = '登录已过期，请重新登录';
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  bool hasModule(String module) => user?.hasModule(module) ?? false;

  bool canAction(String action) => user?.canAction(action) ?? false;

  bool get canManageStaff => hasModule('staff');

  bool get canAccessSettings => hasModule('settings');

  // 销售开单需销售+客户模块，商品目录自动只读依赖；采购开单需采购+商品模块。
  bool get canCreateSale => hasModule('sale') && hasModule('customer');

  bool get canCreatePurchase => hasModule('purchase') && hasModule('product');

  List<int> get allowedNavIndices {
    const modules = [
      'dashboard',
      'inventory',
      'product',
      'purchase',
      'sale',
      'finance',
      'staff',
      'settings',
    ];
    return [
      for (var i = 0; i < modules.length; i++)
        if (hasModule(modules[i])) i,
    ];
  }

  Future<String?> createStockMovement({
    required Product product,
    required String type,
    required double quantity,
    required double unitCost,
    String note = '',
  }) async {
    try {
      await api.createInventory(
        productId: product.id,
        type: type,
        quantity: quantity,
        unitCost: unitCost,
        note: note,
      );
      await refresh(silent: true);
      return null;
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return '登录已过期，请重新登录';
      }
      return e.message;
    } catch (e) {
      return '库存登记失败：$e';
    }
  }

  Future<MutationResult> createProduct({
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
    try {
      final message = await api.createProduct(
        name: name,
        barcode: barcode,
        category: category,
        unit: unit,
        minStock: minStock,
        costPrice: costPrice,
        retailPrice: retailPrice,
        description: description,
        image: image,
      );
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('商品创建失败：$e');
    }
  }

  Future<MutationResult> updateProduct({
    required Product product,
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
    try {
      final message = await api.updateProduct(
        id: product.id,
        name: name,
        barcode: barcode,
        category: category,
        unit: unit,
        minStock: minStock,
        costPrice: costPrice,
        retailPrice: retailPrice,
        description: description,
        image: image,
      );
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('商品保存失败：$e');
    }
  }

  Future<MutationResult> deleteProduct(Product product) async {
    try {
      await api.deleteProduct(product.id);
      await refresh(silent: true);
      return const MutationResult.success('商品已删除');
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('商品删除失败：$e');
    }
  }

  String get _purchaseStatus => switch (purchaseFilter) {
    'audit' || 'receive' => 'pending',
    'received' => 'received',
    'cancelled' => 'cancelled',
    _ => 'all',
  };

  String? get _purchaseAudit => switch (purchaseFilter) {
    'audit' => 'pending',
    'receive' => 'approved',
    _ => null,
  };

  Future<void> loadPurchases() async {
    final requestId = ++_purchaseRequest;
    purchaseLoading = true;
    notifyListeners();
    try {
      final result = await api.listPurchases(
        page: purchasePage.page,
        size: purchasePage.size,
        status: _purchaseStatus,
        auditStatus: _purchaseAudit,
        supplier: purchaseSupplier,
        query: purchaseQuery,
      );
      if (requestId != _purchaseRequest) return;
      purchases = result.$1;
      purchasePage = result.$2;
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        authError = '登录已过期，请重新登录';
        return;
      }
      error = e.message;
    } catch (e) {
      error = '采购单加载失败：$e';
    } finally {
      if (requestId == _purchaseRequest) {
        purchaseLoading = false;
        notifyListeners();
      }
    }
  }

  Future<void> setPurchaseFilter(String filter) async {
    if (purchaseFilter == filter) return;
    purchaseFilter = filter;
    purchasePage = PageData(
      page: 1,
      count: purchasePage.count,
      size: purchasePage.size,
    );
    await loadPurchases();
  }

  Future<void> setPurchaseSupplier(String supplier) async {
    if (purchaseSupplier == supplier) return;
    purchaseSupplier = supplier;
    purchasePage = PageData(
      page: 1,
      count: purchasePage.count,
      size: purchasePage.size,
    );
    await loadPurchases();
  }

  Future<void> setPurchaseQuery(String query) async {
    final value = query.trim();
    if (purchaseQuery == value) return;
    purchaseQuery = value;
    purchasePage = PageData(
      page: 1,
      count: purchasePage.count,
      size: purchasePage.size,
    );
    await loadPurchases();
  }

  Future<void> goToPurchasePage(int page) async {
    final total = purchasePage.totalPages;
    final target = page.clamp(1, total);
    if (target == purchasePage.page) return;
    purchasePage = PageData(
      page: target,
      count: purchasePage.count,
      size: purchasePage.size,
    );
    await loadPurchases();
  }

  Future<void> setPurchaseSize(int size) async {
    if (size == purchasePage.size) return;
    purchasePage = PageData(page: 1, count: purchasePage.count, size: size);
    await loadPurchases();
  }

  Future<MutationResult> createPurchase({
    required String supplierId,
    required List<Map<String, dynamic>> items,
    String note = '',
  }) async {
    try {
      final message = await api.createPurchase(
        supplier: supplierId,
        items: items,
        note: note,
      );
      purchasePage = PageData(
        page: 1,
        count: purchasePage.count,
        size: purchasePage.size,
      );
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('采购单创建失败：$e');
    }
  }

  Future<MutationResult> auditPurchase(
    Purchase purchase, {
    required String status,
    String note = '',
  }) async {
    try {
      final message = await api.auditPurchase(
        id: purchase.id,
        status: status,
        note: note,
      );
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('采购单审核失败：$e');
    }
  }

  Future<MutationResult> receivePurchase(Purchase purchase) async {
    try {
      final message = await api.receivePurchase(purchase.id);
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('收货失败：$e');
    }
  }

  Future<MutationResult> deletePurchase(Purchase purchase) async {
    try {
      final message = await api.deletePurchase(purchase.id);
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('采购单删除失败：$e');
    }
  }

  String get _saleStatus => switch (saleFilter) {
    'cancelled' => 'cancelled',
    _ => 'all',
  };

  String? get _salePriceAudit => switch (saleFilter) {
    'audit' => 'pending',
    _ => null,
  };

  String? get _saleDelivery => switch (saleFilter) {
    'delivery' => 'pending',
    'delivered' => 'confirmed',
    _ => null,
  };

  Future<void> loadSales() async {
    final requestId = ++_saleRequest;
    saleLoading = true;
    notifyListeners();
    try {
      final result = await api.listSales(
        page: salePage.page,
        size: salePage.size,
        status: _saleStatus,
        priceAuditStatus: _salePriceAudit,
        deliveryStatus: _saleDelivery,
        client: saleClient,
        query: saleQuery,
      );
      if (requestId != _saleRequest) return;
      sales = result.$1;
      salePage = result.$2;
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        authError = '登录已过期，请重新登录';
        return;
      }
      error = e.message;
    } catch (e) {
      error = '销售单加载失败：$e';
    } finally {
      if (requestId == _saleRequest) {
        saleLoading = false;
        notifyListeners();
      }
    }
  }

  Future<void> setSaleFilter(String filter) async {
    if (saleFilter == filter) return;
    saleFilter = filter;
    salePage = PageData(page: 1, count: salePage.count, size: salePage.size);
    await loadSales();
  }

  Future<void> setSaleClient(String client) async {
    if (saleClient == client) return;
    saleClient = client;
    salePage = PageData(page: 1, count: salePage.count, size: salePage.size);
    await loadSales();
  }

  Future<void> setSaleQuery(String query) async {
    final value = query.trim();
    if (saleQuery == value) return;
    saleQuery = value;
    salePage = PageData(page: 1, count: salePage.count, size: salePage.size);
    await loadSales();
  }

  Future<void> goToSalePage(int page) async {
    final total = salePage.totalPages;
    final target = page.clamp(1, total);
    if (target == salePage.page) return;
    salePage = PageData(
      page: target,
      count: salePage.count,
      size: salePage.size,
    );
    await loadSales();
  }

  Future<void> setSaleSize(int size) async {
    if (size == salePage.size) return;
    salePage = PageData(page: 1, count: salePage.count, size: size);
    await loadSales();
  }

  Future<MutationResult> createSale({
    required String clientId,
    required List<Map<String, dynamic>> items,
    String note = '',
  }) async {
    try {
      final message = await api.createSale(
        client: clientId,
        items: items,
        note: note,
      );
      salePage = PageData(page: 1, count: salePage.count, size: salePage.size);
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('销售单创建失败：$e');
    }
  }

  Future<MutationResult> createInvoice({
    required String clientId,
    required List<Map<String, dynamic>> items,
    required double taxRate,
    required double discount,
    required String date,
    String? expiredDate,
    required List<Map<String, dynamic>> files,
  }) async {
    try {
      final message = await api.createInvoice(
        client: clientId,
        items: items,
        taxRate: taxRate,
        discount: discount,
        date: date,
        expiredDate: expiredDate,
        files: files,
      );
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('发票创建失败：$e');
    }
  }

  Future<MutationResult> auditSalePrice(
    Sale sale, {
    required String status,
    String note = '',
  }) async {
    try {
      final message = await api.auditSalePrice(
        id: sale.id,
        status: status,
        note: note,
      );
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('价格审核失败：$e');
    }
  }

  Future<MutationResult> confirmSaleDelivery(Sale sale) async {
    try {
      final message = await api.confirmSaleDelivery(sale.id);
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('出库确认失败：$e');
    }
  }

  Future<MutationResult> deleteSale(Sale sale) async {
    try {
      final message = await api.deleteSale(sale.id);
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('销售单删除失败：$e');
    }
  }

  Future<MutationResult> confirmReceivable(
    ReceivableDoc doc, {
    required String status,
    String note = '',
  }) async {
    try {
      final message = await api.confirmReceivable(
        doc,
        status: status,
        note: note,
      );
      await refresh(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('应收确认失败：$e');
    }
  }

  Future<MutationResult> createReceipt({
    required ReceivableDoc doc,
    required double amount,
    String ref = '',
    String note = '',
  }) async {
    try {
      await api.createReceipt(doc: doc, amount: amount, ref: ref, note: note);
      await refresh(silent: true);
      final label = doc.isInvoice ? '发票' : '销售单';
      return MutationResult.success(
        '收款已登记：$label #${doc.displayNumber} '
        '${formatMoney(amount)}，台账与现金流水已刷新',
      );
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('收款登记失败：$e');
    }
  }

  Future<MutationResult> createPayment({
    required PayableDoc doc,
    required double amount,
    String method = '',
    String ref = '',
    String note = '',
  }) async {
    try {
      await api.createPayment(
        doc: doc,
        amount: amount,
        method: method,
        ref: ref,
        note: note,
      );
      await refresh(silent: true);
      return MutationResult.success(
        '付款已登记：采购单 #${doc.displayNumber} '
        '${formatMoney(amount)}，应付已回冲',
      );
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('付款登记失败：$e');
    }
  }

  Future<void> loadStaff({bool silent = false}) async {
    if (!canManageStaff) {
      staff = const [];
      staffLoading = false;
      staffError = null;
      notifyListeners();
      return;
    }
    if (!silent) {
      staffLoading = true;
      staffError = null;
      notifyListeners();
    }
    try {
      staff = await api.listStaff();
      staffError = null;
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        authError = '登录已过期，请重新登录';
        return;
      }
      staffError = e.message;
    } catch (e) {
      staffError = '员工名录加载失败：$e';
    } finally {
      staffLoading = false;
      notifyListeners();
    }
  }

  Future<MutationResult> createStaff({
    required String name,
    required String password,
    required String role,
    required String permissionMode,
    required List<String> permissions,
  }) async {
    try {
      final message = await api.createStaff(
        name: name,
        password: password,
        role: role,
        permissionMode: permissionMode,
        permissions: permissions,
      );
      await loadStaff(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('员工创建失败：$e');
    }
  }

  Future<MutationResult> updateStaff(
    StaffMember member, {
    required String name,
    required String role,
    required bool enabled,
    required String permissionMode,
    required List<String> permissions,
  }) async {
    try {
      final message = await api.updateStaff(
        id: member.id,
        name: name,
        role: member.isOwner ? null : role,
        enabled: member.isOwner ? null : enabled,
        permissionMode: member.isOwner ? null : permissionMode,
        permissions: member.isOwner ? null : permissions,
      );
      await loadStaff(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('员工保存失败：$e');
    }
  }

  Future<MutationResult> setStaffEnabled(
    StaffMember member,
    bool enabled,
  ) async {
    try {
      final message = await api.updateStaff(id: member.id, enabled: enabled);
      await loadStaff(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('账号状态更新失败：$e');
    }
  }

  Future<MutationResult> resetStaffPassword(
    StaffMember member,
    String password,
  ) async {
    try {
      final message = await api.resetStaffPassword(
        id: member.id,
        password: password,
      );
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('密码重置失败：$e');
    }
  }

  Future<MutationResult> removeStaff(StaffMember member) async {
    try {
      final message = await api.deleteStaff(member.id);
      await loadStaff(silent: true);
      return MutationResult.success(message);
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        return const MutationResult.failure('登录已过期，请重新登录');
      }
      return MutationResult.failure(e.message);
    } catch (e) {
      return MutationResult.failure('员工删除失败：$e');
    }
  }

  Future<void> loadFlows({bool resetScroll = false}) async {
    final requestId = ++_flowRequest;
    flowLoading = true;
    error = null;
    notifyListeners();
    try {
      final result = await api.listFlows(
        page: flowPage.page,
        size: flowPage.size,
        type: flowType,
      );
      if (requestId != _flowRequest) return;
      flows = result.$1;
      flowPage = result.$2;
    } on ApiException catch (e) {
      if (e.status == 401) {
        await logout();
        authError = '登录已过期，请重新登录';
        return;
      }
      error = e.message;
    } catch (e) {
      error = '流水加载失败：$e';
    } finally {
      if (requestId == _flowRequest) {
        flowLoading = false;
        notifyListeners();
      }
    }
  }

  Future<void> setFlowType(String type) async {
    if (flowType == type) return;
    flowType = type;
    flowPage = PageData(page: 1, count: flowPage.count, size: flowPage.size);
    await loadFlows();
  }

  Future<void> goToFlowPage(int page) async {
    final total = flowPage.totalPages;
    final target = page.clamp(1, total);
    if (target == flowPage.page) return;
    flowPage = PageData(
      page: target,
      count: flowPage.count,
      size: flowPage.size,
    );
    await loadFlows();
  }

  Future<void> setFlowSize(int size) async {
    if (size == flowPage.size) return;
    flowPage = PageData(page: 1, count: flowPage.count, size: size);
    await loadFlows();
  }

  Product? productFor(InventoryFlow flow) => productIndex[flow.productId];

  @override
  void dispose() {
    api.dispose();
    super.dispose();
  }
}

class MutationResult {
  const MutationResult.success(this.message) : ok = true;
  const MutationResult.failure(this.message) : ok = false;

  final bool ok;
  final String message;
}
