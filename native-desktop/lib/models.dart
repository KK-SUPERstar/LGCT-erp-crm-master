class Product {
  final String id;
  final String name;
  final String barcode;
  final String category;
  final double stock;
  final double reserved;
  final double costPrice;
  final double retailPrice;
  final double minStock;
  final String unit;
  final String description;
  final String supplierId;
  final String auditStatus;
  final String? supplierName;
  final String image;

  Product({
    required this.id,
    required this.name,
    required this.barcode,
    required this.category,
    required this.stock,
    required this.reserved,
    required this.costPrice,
    required this.retailPrice,
    required this.minStock,
    this.unit = '件',
    this.description = '',
    this.supplierId = '',
    this.auditStatus = '',
    this.supplierName,
    this.image = '',
  });

  double get available => stock - reserved;
  double get stockValue => stock * costPrice;
  bool get isLowStock => stock <= 0 || (minStock > 0 && stock <= minStock);

  factory Product.fromJson(Map<String, dynamic> json) {
    final supplier = json['supplier'];
    return Product(
      id: (json['_id'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      barcode: (json['barcode'] ?? '').toString(),
      category: (json['category'] ?? '').toString(),
      stock: toDouble(json['stock']),
      reserved: toDouble(json['reserved']),
      costPrice: toDouble(json['costPrice']),
      retailPrice: toDouble(json['retailPrice']),
      minStock: toDouble(json['minStock']),
      unit: (json['unit'] ?? '件').toString(),
      description: (json['description'] ?? '').toString(),
      supplierId: supplier is Map
          ? (supplier['_id'] ?? '').toString()
          : (supplier ?? '').toString(),
      auditStatus: (json['auditStatus'] ?? '').toString(),
      supplierName: supplier is Map
          ? (supplier['name'] ?? '').toString()
          : null,
      image: (json['image'] ?? '').toString(),
    );
  }
}

class Supplier {
  final String id;
  final String code;
  final String name;
  final String contact;
  final String phone;

  Supplier({
    required this.id,
    required this.code,
    required this.name,
    required this.contact,
    required this.phone,
  });

  factory Supplier.fromJson(Map<String, dynamic> json) => Supplier(
    id: (json['_id'] ?? '').toString(),
    code: (json['code'] ?? '').toString(),
    name: (json['name'] ?? '').toString(),
    contact: (json['contact'] ?? '').toString(),
    phone: (json['phone'] ?? '').toString(),
  );
}

class PurchaseItem {
  final String productId;
  final String name;
  final String barcode;
  final double quantity;
  final double costPrice;
  final double amount;

  PurchaseItem({
    required this.productId,
    required this.name,
    required this.barcode,
    required this.quantity,
    required this.costPrice,
    required this.amount,
  });

  factory PurchaseItem.fromJson(Map<String, dynamic> json) {
    final product = json['product'];
    return PurchaseItem(
      productId: product is Map
          ? (product['_id'] ?? '').toString()
          : (product ?? '').toString(),
      name: product is Map
          ? (product['name'] ?? json['name'] ?? '').toString()
          : (json['name'] ?? '').toString(),
      barcode: (json['barcode'] ?? '').toString(),
      quantity: toDouble(json['quantity']),
      costPrice: toDouble(json['costPrice']),
      amount: toDouble(json['amount']) == 0
          ? toDouble(json['quantity']) * toDouble(json['costPrice'])
          : toDouble(json['amount']),
    );
  }
}

class Purchase {
  final String id;
  final String number;
  final String supplierId;
  final String supplierName;
  final DateTime date;
  final List<PurchaseItem> items;
  final double totalAmount;
  final double paidAmount;
  final double returnedAmount;
  final String status;
  final String auditStatus;
  final String note;
  final String reviewNote;
  final String receiveNote;
  final DateTime? receivedAt;

  Purchase({
    required this.id,
    required this.number,
    required this.supplierId,
    required this.supplierName,
    required this.date,
    required this.items,
    required this.totalAmount,
    required this.paidAmount,
    required this.returnedAmount,
    required this.status,
    required this.auditStatus,
    required this.note,
    required this.reviewNote,
    required this.receiveNote,
    required this.receivedAt,
  });

  String get displayNumber {
    final value = number.replaceFirst(RegExp(r'\.0+$'), '');
    return value.isEmpty ? '—' : value;
  }

  double get openAmount {
    final value = totalAmount - returnedAmount - paidAmount;
    return value < 0 ? 0 : value;
  }

  bool get isCancelled => status == 'cancelled';
  bool get isReceived => status == 'received';
  bool get isPending => status == 'pending';
  bool get needsAudit => isPending && auditStatus == 'pending';
  bool get needsReceive => isPending && auditStatus == 'approved';

  factory Purchase.fromJson(Map<String, dynamic> json) {
    final supplier = json['supplier'];
    final rawItems = json['items'];
    return Purchase(
      id: (json['_id'] ?? '').toString(),
      number: (json['number'] ?? '').toString(),
      supplierId: supplier is Map
          ? (supplier['_id'] ?? '').toString()
          : (supplier ?? '').toString(),
      supplierName: supplier is Map ? (supplier['name'] ?? '').toString() : '',
      date:
          DateTime.tryParse((json['date'] ?? '').toString())?.toLocal() ??
          DateTime.now(),
      items: rawItems is List
          ? rawItems
                .whereType<Map>()
                .map(
                  (item) => PurchaseItem.fromJson(item.cast<String, dynamic>()),
                )
                .toList()
          : const [],
      totalAmount: toDouble(json['totalAmount']),
      paidAmount: toDouble(json['paidAmount']),
      returnedAmount: toDouble(json['returnedAmount']),
      status: (json['status'] ?? 'pending').toString(),
      auditStatus: (json['auditStatus'] ?? 'pending').toString(),
      note: (json['note'] ?? '').toString(),
      reviewNote: (json['reviewNote'] ?? '').toString(),
      receiveNote: (json['receiveNote'] ?? '').toString(),
      receivedAt: DateTime.tryParse((json['receivedAt'] ?? '').toString())
          ?.toLocal(),
    );
  }
}

class PurchaseStats {
  final int count;
  final double total;
  final int receivedCount;
  final double receivedTotal;
  final int pendingAudit;
  final int pendingReceive;
  final double openPayable;

  const PurchaseStats({
    required this.count,
    required this.total,
    required this.receivedCount,
    required this.receivedTotal,
    required this.pendingAudit,
    required this.pendingReceive,
    required this.openPayable,
  });

  const PurchaseStats.empty()
    : count = 0,
      total = 0,
      receivedCount = 0,
      receivedTotal = 0,
      pendingAudit = 0,
      pendingReceive = 0,
      openPayable = 0;

  factory PurchaseStats.fromAnalytics(Map<String, dynamic> result) {
    final rows = (result['purchases'] as List? ?? const []);
    var pendingAudit = 0;
    var pendingReceive = 0;
    var openPayable = 0.0;
    for (final item in rows.whereType<Map>()) {
      final status = (item['status'] ?? 'pending').toString();
      final audit = (item['auditStatus'] ?? 'pending').toString();
      if (status == 'pending' && audit == 'pending') pendingAudit++;
      if (status == 'pending' && audit == 'approved') pendingReceive++;
      if (status == 'received') {
        final total = toDouble(item['totalAmount']);
        final returned = toDouble(item['returnedAmount']);
        final paid = toDouble(item['paidAmount']);
        final open = total - returned - paid;
        if (open > 0.005) openPayable += open;
      }
    }
    return PurchaseStats(
      count: toInt(result['count'], 0),
      total: toDouble(result['total']),
      receivedCount: toInt(result['receivedCount'], 0),
      receivedTotal: toDouble(result['receivedTotal']),
      pendingAudit: pendingAudit,
      pendingReceive: pendingReceive,
      openPayable: openPayable,
    );
  }
}

class Client {
  final String id;
  final String name;
  final String phone;
  final String email;
  final String address;

  Client({
    required this.id,
    required this.name,
    required this.phone,
    required this.email,
    required this.address,
  });

  factory Client.fromJson(Map<String, dynamic> json) => Client(
    id: (json['_id'] ?? '').toString(),
    name: (json['name'] ?? '').toString(),
    phone: (json['phone'] ?? '').toString(),
    email: (json['email'] ?? '').toString(),
    address: (json['address'] ?? '').toString(),
  );
}

class SaleItem {
  final String productId;
  final String name;
  final String barcode;
  final double quantity;
  final double price;
  final double costPrice;
  final double amount;

  SaleItem({
    required this.productId,
    required this.name,
    required this.barcode,
    required this.quantity,
    required this.price,
    required this.costPrice,
    required this.amount,
  });

  double get profit => amount - quantity * costPrice;

  factory SaleItem.fromJson(Map<String, dynamic> json) {
    final product = json['product'];
    final quantity = toDouble(json['quantity']);
    final price = toDouble(json['price']);
    return SaleItem(
      productId: product is Map
          ? (product['_id'] ?? '').toString()
          : (product ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      barcode: (json['barcode'] ?? '').toString(),
      quantity: quantity,
      price: price,
      costPrice: toDouble(json['costPrice']),
      amount: toDouble(json['amount']) == 0
          ? quantity * price
          : toDouble(json['amount']),
    );
  }
}

class Sale {
  final String id;
  final String number;
  final String clientId;
  final String clientName;
  final DateTime date;
  final List<SaleItem> items;
  final double totalAmount;
  final double totalCost;
  final double grossProfit;
  final double paidAmount;
  final double returnDeducted;
  final String status;
  final String deliveryStatus;
  final String priceAuditStatus;
  final String receivableStatus;
  final String paymentStatus;
  final String note;
  final String priceAuditNote;
  final DateTime? deliveryAt;
  final DateTime? priceAuditAt;
  final DateTime? createdAt;

  Sale({
    required this.id,
    required this.number,
    required this.clientId,
    required this.clientName,
    required this.date,
    required this.items,
    required this.totalAmount,
    required this.totalCost,
    required this.grossProfit,
    required this.paidAmount,
    required this.returnDeducted,
    required this.status,
    required this.deliveryStatus,
    required this.priceAuditStatus,
    required this.receivableStatus,
    required this.paymentStatus,
    required this.note,
    required this.priceAuditNote,
    required this.deliveryAt,
    required this.priceAuditAt,
    required this.createdAt,
  });

  String get displayNumber {
    final value = number.replaceFirst(RegExp(r'\.0+$'), '');
    return value.isEmpty ? '—' : value;
  }

  double get openAmount {
    final value = totalAmount - returnDeducted - paidAmount;
    return value < 0 ? 0 : value;
  }

  double get marginRate =>
      totalAmount <= 0 ? 0 : grossProfit / totalAmount * 100;

  bool get isCancelled => status == 'cancelled';
  bool get isDelivered => deliveryStatus == 'confirmed';
  bool get isPriceAudited => priceAuditStatus == 'approved';
  bool get isPriceRejected => priceAuditStatus == 'rejected';
  bool get needsPriceAudit =>
      !isCancelled && priceAuditStatus != 'approved' && !isPriceRejected;
  bool get needsDelivery =>
      !isCancelled && !isDelivered && priceAuditStatus == 'approved';

  factory Sale.fromJson(Map<String, dynamic> json) {
    final client = json['client'];
    final rawItems = json['items'];
    return Sale(
      id: (json['_id'] ?? '').toString(),
      number: (json['number'] ?? '').toString(),
      clientId: client is Map
          ? (client['_id'] ?? '').toString()
          : (client ?? '').toString(),
      clientName: client is Map
          ? (client['name'] ?? '').toString()
          : (json['clientName'] ?? '').toString(),
      date:
          DateTime.tryParse((json['date'] ?? '').toString())?.toLocal() ??
          DateTime.now(),
      items: rawItems is List
          ? rawItems
                .whereType<Map>()
                .map((item) => SaleItem.fromJson(item.cast<String, dynamic>()))
                .toList()
          : const [],
      totalAmount: toDouble(json['totalAmount']),
      totalCost: toDouble(json['totalCost']),
      grossProfit: toDouble(json['grossProfit']),
      paidAmount: toDouble(json['paidAmount']),
      returnDeducted: toDouble(json['returnDeducted']),
      status: (json['status'] ?? 'confirmed').toString(),
      deliveryStatus: (json['deliveryStatus'] ?? 'pending').toString(),
      priceAuditStatus: (json['priceAuditStatus'] ?? 'pending').toString(),
      receivableStatus: (json['receivableStatus'] ?? 'pending').toString(),
      paymentStatus: (json['paymentStatus'] ?? 'unpaid').toString(),
      note: (json['note'] ?? '').toString(),
      priceAuditNote: (json['priceAuditNote'] ?? '').toString(),
      deliveryAt: DateTime.tryParse((json['deliveryAt'] ?? '').toString())
          ?.toLocal(),
      priceAuditAt: DateTime.tryParse((json['priceAuditAt'] ?? '').toString())
          ?.toLocal(),
      createdAt: DateTime.tryParse((json['created'] ?? '').toString())
          ?.toLocal(),
    );
  }
}

class SaleStats {
  final int count;
  final double revenue;
  final double grossProfit;
  final int pendingDelivery;
  final int pendingPriceAudit;
  final double receivableOutstanding;
  final int receivableCount;

  const SaleStats({
    required this.count,
    required this.revenue,
    required this.grossProfit,
    required this.pendingDelivery,
    required this.pendingPriceAudit,
    required this.receivableOutstanding,
    required this.receivableCount,
  });

  const SaleStats.empty()
    : count = 0,
      revenue = 0,
      grossProfit = 0,
      pendingDelivery = 0,
      pendingPriceAudit = 0,
      receivableOutstanding = 0,
      receivableCount = 0;

  factory SaleStats.fromApi(
    Map<String, dynamic> analytics,
    List<dynamic> deliveries,
    List<dynamic> receivables,
  ) {
    var open = 0.0;
    var openCount = 0;
    for (final row in receivables.whereType<Map>()) {
      if ((row['docType'] ?? '').toString() != 'sale') continue;
      final outstanding = toDouble(row['outstanding']);
      if (outstanding > 0.005) {
        open += outstanding;
        openCount++;
      }
    }
    var pendingPriceAudit = 0;
    for (final row
        in (analytics['sales'] as List? ?? const []).whereType<Map>()) {
      if ((row['status'] ?? '').toString() == 'cancelled') continue;
      if ((row['priceAuditStatus'] ?? '').toString() == 'pending') {
        pendingPriceAudit++;
      }
    }
    return SaleStats(
      count: toInt(analytics['count'], 0),
      revenue: toDouble(analytics['revenue']),
      grossProfit: toDouble(analytics['grossProfit']),
      pendingDelivery: deliveries.length,
      pendingPriceAudit: pendingPriceAudit,
      receivableOutstanding: open,
      receivableCount: openCount,
    );
  }
}

class ReceivableDoc {
  final String id;
  final String docType;
  final String number;
  final String partyName;
  final String partyId;
  final DateTime date;
  final double totalAmount;
  final double paidAmount;
  final double returnDeducted;
  final double outstanding;
  final double settledAmount;
  final double settleable;
  final String receivableStatus;
  final String receiptStatus;
  final String settlementStatus;
  final String status;
  final String note;

  ReceivableDoc({
    required this.id,
    required this.docType,
    required this.number,
    required this.partyName,
    required this.partyId,
    required this.date,
    required this.totalAmount,
    required this.paidAmount,
    required this.returnDeducted,
    required this.outstanding,
    required this.settledAmount,
    required this.settleable,
    required this.receivableStatus,
    required this.receiptStatus,
    required this.settlementStatus,
    required this.status,
    required this.note,
  });

  bool get isInvoice => docType == 'invoice';
  bool get needsConfirm =>
      !isInvoice && !isCancelled && receivableStatus == 'pending';
  bool get isConfirmed => isInvoice || receivableStatus == 'confirmed';
  bool get isCancelled => status == 'cancelled';
  bool get canReceipt => !isCancelled && isConfirmed && outstanding > 0.005;
  bool get partiallyPaid => paidAmount > 0.005;

  String get displayNumber {
    final value = number.replaceFirst(RegExp(r'\.0+$'), '');
    return value.isEmpty ? '—' : value;
  }

  factory ReceivableDoc.fromJson(Map<String, dynamic> json) {
    final client = json['client'];
    return ReceivableDoc(
      id: (json['_id'] ?? '').toString(),
      docType: (json['docType'] ?? 'sale').toString(),
      number: (json['number'] ?? '').toString(),
      partyName: client is Map
          ? (client['name'] ?? '未指定客户').toString()
          : '未指定客户',
      partyId: client is Map
          ? (client['_id'] ?? '').toString()
          : (client ?? '').toString(),
      date:
          DateTime.tryParse((json['date'] ?? '').toString())?.toLocal() ??
          DateTime.now(),
      totalAmount: toDouble(json['totalAmount']),
      paidAmount: toDouble(json['paidAmount']),
      returnDeducted: toDouble(json['returnDeducted']),
      outstanding: toDouble(json['outstanding']),
      settledAmount: toDouble(json['settledAmount']),
      settleable: toDouble(json['settleable']),
      receivableStatus: (json['receivableStatus'] ?? 'pending').toString(),
      receiptStatus: (json['receiptStatus'] ?? 'pending').toString(),
      settlementStatus: (json['settlementStatus'] ?? 'open').toString(),
      status: (json['status'] ?? 'confirmed').toString(),
      note: (json['note'] ?? '').toString(),
    );
  }
}

class PayableDoc {
  final String id;
  final String number;
  final String supplierId;
  final String supplierName;
  final DateTime date;
  final double totalAmount;
  final double returnedAmount;
  final double paidAmount;
  final double outstanding;
  final String status;
  final String payableStatus;
  final String note;

  PayableDoc({
    required this.id,
    required this.number,
    required this.supplierId,
    required this.supplierName,
    required this.date,
    required this.totalAmount,
    required this.returnedAmount,
    required this.paidAmount,
    required this.outstanding,
    required this.status,
    required this.payableStatus,
    required this.note,
  });

  bool get partiallyPaid => paidAmount > 0.005;
  bool get canPay => outstanding > 0.005 && status == 'received';

  String get displayNumber {
    final value = number.replaceFirst(RegExp(r'\.0+$'), '');
    return value.isEmpty ? '—' : value;
  }

  factory PayableDoc.fromJson(Map<String, dynamic> json) {
    final supplier = json['supplier'];
    final total = toDouble(json['totalAmount']);
    final returned = toDouble(json['returnedAmount']);
    final paid = toDouble(json['paidAmount']);
    final open = total - returned - paid;
    return PayableDoc(
      id: (json['_id'] ?? '').toString(),
      number: (json['number'] ?? '').toString(),
      supplierId: supplier is Map
          ? (supplier['_id'] ?? '').toString()
          : (supplier ?? '').toString(),
      supplierName: (json['supplierName'] ?? '').toString().isEmpty
          ? (supplier is Map
                ? (supplier['name'] ?? '未指定供应商').toString()
                : '未指定供应商')
          : (json['supplierName'] ?? '').toString(),
      date:
          DateTime.tryParse((json['date'] ?? '').toString())?.toLocal() ??
          DateTime.now(),
      totalAmount: total,
      returnedAmount: returned,
      paidAmount: paid,
      outstanding: open < 0 ? 0 : open,
      status: (json['status'] ?? 'received').toString(),
      payableStatus: (json['payableStatus'] ?? 'open').toString(),
      note: (json['note'] ?? '').toString(),
    );
  }
}

class CashFlowDay {
  final String date;
  final double inflow;
  final double outflow;
  final double net;

  const CashFlowDay({
    required this.date,
    required this.inflow,
    required this.outflow,
    required this.net,
  });

  factory CashFlowDay.fromJson(Map<String, dynamic> json) => CashFlowDay(
    date: (json['date'] ?? '').toString(),
    inflow: toDouble(json['inflow']),
    outflow: toDouble(json['outflow']),
    net: toDouble(json['inflow']) - toDouble(json['outflow']),
  );
}

class FinanceStats {
  final double receivable;
  final double payable;
  final double cash;
  final double inventory;
  final double assetsTotal;
  final double equity;
  final double netProfit;
  final double salesRevenue;
  final double totalIncome;
  final double totalExpense;
  final List<CashFlowDay> cashFlow;

  const FinanceStats({
    required this.receivable,
    required this.payable,
    required this.cash,
    required this.inventory,
    required this.assetsTotal,
    required this.equity,
    required this.netProfit,
    required this.salesRevenue,
    required this.totalIncome,
    required this.totalExpense,
    required this.cashFlow,
  });

  const FinanceStats.empty()
    : receivable = 0,
      payable = 0,
      cash = 0,
      inventory = 0,
      assetsTotal = 0,
      equity = 0,
      netProfit = 0,
      salesRevenue = 0,
      totalIncome = 0,
      totalExpense = 0,
      cashFlow = const [];

  factory FinanceStats.fromJson(Map<String, dynamic> json) {
    final balance =
        (json['balance'] as Map?)?.cast<String, dynamic>() ?? const {};
    final assets =
        (balance['assets'] as Map?)?.cast<String, dynamic>() ?? const {};
    final liabilities =
        (balance['liabilities'] as Map?)?.cast<String, dynamic>() ?? const {};
    final profit =
        (json['profit'] as Map?)?.cast<String, dynamic>() ?? const {};
    final expenseIncome =
        (json['expenseIncome'] as Map?)?.cast<String, dynamic>() ?? const {};
    final flows = (json['cashFlow'] as List? ?? const [])
        .whereType<Map>()
        .map((e) => CashFlowDay.fromJson(e.cast<String, dynamic>()))
        .toList();
    return FinanceStats(
      receivable: toDouble(assets['receivable']),
      payable: toDouble(liabilities['payable']),
      cash: toDouble(assets['cash']),
      inventory: toDouble(assets['inventory']),
      assetsTotal: toDouble(assets['total']),
      equity: toDouble(balance['equity']),
      netProfit: toDouble(profit['netProfit']),
      salesRevenue: toDouble(profit['salesRevenue']),
      totalIncome: toDouble(expenseIncome['totalIncome']),
      totalExpense: toDouble(expenseIncome['totalExpense']),
      cashFlow: flows,
    );
  }
}

class InventoryFlow {
  final String id;
  final String type;
  final double quantity;
  final String sourceType;
  final String? sourceId;
  final String? sourceNumber;
  final double unitCost;
  final DateTime date;
  final String? note;
  final String operatorName;
  final String productId;
  final String productName;

  InventoryFlow({
    required this.id,
    required this.type,
    required this.quantity,
    required this.sourceType,
    required this.sourceId,
    required this.sourceNumber,
    required this.unitCost,
    required this.date,
    required this.note,
    required this.operatorName,
    required this.productId,
    required this.productName,
  });

  bool get isInbound => type == 'in';
  double get costAmount => quantity * unitCost;

  factory InventoryFlow.fromJson(Map<String, dynamic> json) {
    final product = json['product'];
    final createdBy = json['createdBy'];
    return InventoryFlow(
      id: (json['_id'] ?? '').toString(),
      type: (json['type'] ?? 'in').toString(),
      quantity: toDouble(json['quantity']),
      sourceType: (json['sourceType'] ?? 'manual').toString(),
      sourceId: json['sourceId']?.toString(),
      sourceNumber: json['sourceNumber']?.toString(),
      unitCost: toDouble(json['unitCost']),
      date:
          DateTime.tryParse((json['date'] ?? '').toString())?.toLocal() ??
          DateTime.now(),
      note: json['note']?.toString(),
      operatorName: createdBy is Map
          ? [
              createdBy['surname'],
              createdBy['name'],
            ].where((e) => e != null && e.toString().isNotEmpty).join()
          : '',
      productId: product is Map
          ? (product['_id'] ?? '').toString()
          : (product ?? '').toString(),
      productName: product is Map ? (product['name'] ?? '').toString() : '',
    );
  }
}

const staffRoleLabels = <String, String>{
  'owner': '管理员',
  'business': '业务员',
  'finance': '财务',
  'warehouse': '仓库',
};

const staffModuleLabels = <String, String>{
  'dashboard': '概览',
  'customer': '客户',
  'invoice': '发票',
  'sale': '销售',
  'finance': '财务',
  'product': '商品',
  'inventory': '库存',
  'purchase': '采购',
  'settings': '系统设置',
  'staff': '员工管理',
  'approve': '单据审核',
};

const staffRoleDefaults = <String, List<String>>{
  'business': ['dashboard', 'customer', 'invoice', 'sale'],
  'finance': ['dashboard', 'finance', 'sale'],
  'warehouse': ['dashboard', 'product', 'inventory', 'purchase'],
};

const staffGrantableFallback = <String>[
  'dashboard',
  'customer',
  'invoice',
  'sale',
  'finance',
  'product',
  'inventory',
  'purchase',
];

String staffRoleLabel(String role) => staffRoleLabels[role] ?? role;

String staffModuleLabel(String module) => staffModuleLabels[module] ?? module;

List<String> _stringList(dynamic raw) {
  if (raw is! List) return const [];
  final seen = <String>{};
  final values = <String>[];
  for (final item in raw) {
    final value = item?.toString().trim() ?? '';
    if (value.isEmpty || !seen.add(value)) continue;
    values.add(value);
  }
  return values;
}

class StaffMember {
  final String id;
  final String name;
  final String email;
  final bool enabled;
  final String role;
  final String permissionMode;
  final List<String> permissions;
  final List<String> modules;
  final List<String> roleModules;
  final List<String> grantableModules;
  final DateTime? created;

  const StaffMember({
    required this.id,
    required this.name,
    required this.email,
    required this.enabled,
    required this.role,
    required this.permissionMode,
    required this.permissions,
    required this.modules,
    required this.roleModules,
    required this.grantableModules,
    required this.created,
  });

  bool get isOwner => role == 'owner';
  String get roleLabel => staffRoleLabel(role);

  String get permissionModeLabel {
    if (isOwner) return '管理员全权';
    return switch (permissionMode) {
      'all' => '全部模块',
      'custom' => '自定义模块',
      _ => '按角色默认',
    };
  }

  String get permissionSummary {
    if (isOwner) return '全部权限（管理员）';
    if (permissionMode == 'all') return '全部业务模块';
    if (permissionMode == 'role') return '按角色默认 · $roleLabel';
    final labels = modules.map(staffModuleLabel).toList();
    return labels.isEmpty ? '未分配模块权限' : labels.join('、');
  }

  List<String> get visibleModules {
    final values = modules.isNotEmpty
        ? modules
        : (permissionMode == 'role'
              ? (staffRoleDefaults[role] ?? const [])
              : permissions);
    return values.where(staffModuleLabels.containsKey).toList();
  }

  String get loginAccount => name.trim().isNotEmpty ? name.trim() : email;

  String get initials {
    final value = name.trim();
    if (value.isEmpty) return '?';
    return value.substring(0, 1);
  }

  factory StaffMember.fromJson(Map<String, dynamic> json) {
    final permissions = _stringList(json['permissions']);
    final role = (json['role'] ?? 'business').toString();
    final mode = (json['permissionMode'] ?? '').toString();
    return StaffMember(
      id: (json['_id'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      email: (json['email'] ?? '').toString(),
      enabled: json['enabled'] != false,
      role: role,
      permissionMode: ['all', 'role', 'custom'].contains(mode)
          ? mode
          : (permissions.isNotEmpty ? 'custom' : 'role'),
      permissions: permissions,
      modules: _stringList(json['modules']),
      roleModules: _stringList(json['roleModules'] ?? staffRoleDefaults[role]),
      grantableModules: _stringList(
        json['grantableModules'] ?? staffGrantableFallback,
      ),
      created: DateTime.tryParse((json['created'] ?? '').toString())?.toLocal(),
    );
  }
}

class AuthUser {
  final String id;
  final String name;
  final String email;
  final String role;
  final String token;
  final List<String> permissions;
  final List<String> modules;
  final List<String> actions;

  AuthUser({
    required this.id,
    required this.name,
    required this.email,
    required this.role,
    required this.token,
    this.permissions = const [],
    this.modules = const [],
    this.actions = const [],
  });

  bool get isOwner => role.toLowerCase() == 'owner';

  bool hasModule(String module) => isOwner || modules.contains(module);

  bool canAction(String action) => isOwner || actions.contains(action);

  AuthUser copyWith({
    String? name,
    String? token,
    List<String>? permissions,
    List<String>? modules,
    List<String>? actions,
  }) => AuthUser(
    id: id,
    name: name ?? this.name,
    email: email,
    role: role,
    token: token ?? this.token,
    permissions: permissions ?? this.permissions,
    modules: modules ?? this.modules,
    actions: actions ?? this.actions,
  );

  factory AuthUser.fromJson(Map<String, dynamic> json) {
    final parts = [
      json['surname'],
      json['name'],
    ].where((e) => e != null && e.toString().trim().isNotEmpty).join();
    final role = (json['role'] ?? '').toString();
    final permissions = _stringList(json['permissions']);
    final modules = _stringList(json['modules']);
    final allModules = _stringList(json['allModules']);
    return AuthUser(
      id: (json['_id'] ?? '').toString(),
      name: parts.isEmpty ? (json['email'] ?? '管理员').toString() : parts,
      email: (json['email'] ?? '').toString(),
      role: role,
      token: (json['token'] ?? '').toString(),
      permissions: permissions,
      modules: modules.isNotEmpty
          ? modules
          : (role.toLowerCase() == 'owner' ? allModules : const []),
      actions: _stringList(json['actions']),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'email': email,
    'role': role,
    'token': token,
    'permissions': permissions,
    'modules': modules,
    'actions': actions,
  };

  factory AuthUser.fromSessionJson(Map<String, dynamic> json) => AuthUser(
    id: (json['id'] ?? '').toString(),
    name: (json['name'] ?? '').toString(),
    email: (json['email'] ?? '').toString(),
    role: (json['role'] ?? '').toString(),
    token: (json['token'] ?? '').toString(),
    permissions: _stringList(json['permissions']),
    modules: _stringList(json['modules']),
    actions: _stringList(json['actions']),
  );
}

class BackupEndpointConfig {
  final String engine;
  final String host;
  final int port;
  final String database;
  final String user;
  final bool ssl;
  final bool hasPassword;

  const BackupEndpointConfig({
    required this.engine,
    required this.host,
    required this.port,
    required this.database,
    required this.user,
    required this.ssl,
    required this.hasPassword,
  });

  factory BackupEndpointConfig.fromJson(Map<String, dynamic> json) {
    return BackupEndpointConfig(
      engine: (json['engine'] ?? 'selfhost').toString(),
      host: (json['host'] ?? '').toString(),
      port: toInt(json['port'], 5432),
      database: (json['database'] ?? '').toString(),
      user: (json['user'] ?? '').toString(),
      ssl: json['ssl'] != false,
      hasPassword: json['hasPassword'] == true,
    );
  }
}

class BackupConfig {
  final bool enabled;
  final BackupEndpointConfig source;
  final BackupEndpointConfig target;
  final String scheduleMode;
  final int intervalHours;
  final int weekday;
  final int hour;
  final int minute;
  final DateTime? lastRunAt;
  final String lastStatus;
  final String envSourceHost;
  final String envTargetHost;

  const BackupConfig({
    required this.enabled,
    required this.source,
    required this.target,
    required this.scheduleMode,
    required this.intervalHours,
    required this.weekday,
    required this.hour,
    required this.minute,
    required this.lastRunAt,
    required this.lastStatus,
    required this.envSourceHost,
    required this.envTargetHost,
  });

  factory BackupConfig.fromJson(Map<String, dynamic> json) {
    final env = (json['env'] as Map?)?.cast<String, dynamic>() ?? const {};
    return BackupConfig(
      enabled: json['enabled'] == true,
      source: BackupEndpointConfig.fromJson(
        (json['source'] as Map?)?.cast<String, dynamic>() ?? const {},
      ),
      target: BackupEndpointConfig.fromJson(
        (json['target'] as Map?)?.cast<String, dynamic>() ?? const {},
      ),
      scheduleMode: (json['scheduleMode'] ?? 'daily').toString(),
      intervalHours: toInt(json['intervalHours'], 24),
      weekday: toInt(json['weekday'], 1),
      hour: toInt(json['hour'], 2),
      minute: toInt(json['minute'], 30),
      lastRunAt: DateTime.tryParse((json['lastRunAt'] ?? '').toString())
          ?.toLocal(),
      lastStatus: (json['lastStatus'] ?? '').toString(),
      envSourceHost: (env['sourceHost'] ?? '').toString(),
      envTargetHost: (env['targetHost'] ?? '').toString(),
    );
  }
}

class BackupRecord {
  final String id;
  final String triggerType;
  final String status;
  final int tables;
  final int rows;
  final int durationMs;
  final String message;
  final String sourceHost;
  final String targetHost;
  final DateTime? startedAt;
  final DateTime? finishedAt;

  const BackupRecord({
    required this.id,
    required this.triggerType,
    required this.status,
    required this.tables,
    required this.rows,
    required this.durationMs,
    required this.message,
    required this.sourceHost,
    required this.targetHost,
    required this.startedAt,
    required this.finishedAt,
  });

  factory BackupRecord.fromJson(Map<String, dynamic> json) {
    return BackupRecord(
      id: (json['_id'] ?? '').toString(),
      triggerType: (json['triggerType'] ?? '').toString(),
      status: (json['status'] ?? '').toString(),
      tables: toInt(json['tables'], 0),
      rows: toInt(json['rows'], 0),
      durationMs: toInt(json['durationMs'], 0),
      message: (json['message'] ?? '').toString(),
      sourceHost: (json['sourceHost'] ?? '').toString(),
      targetHost: (json['targetHost'] ?? '').toString(),
      startedAt: DateTime.tryParse((json['startedAt'] ?? '').toString())
          ?.toLocal(),
      finishedAt: DateTime.tryParse((json['finishedAt'] ?? '').toString())
          ?.toLocal(),
    );
  }
}

class BackupTestSide {
  final bool ok;
  final String host;
  final String database;
  final String user;
  final int tables;
  final String version;
  final String message;
  final String ip;
  final String location;
  final int latencyMs;
  final int queryMs;

  const BackupTestSide({
    required this.ok,
    required this.host,
    required this.database,
    required this.user,
    required this.tables,
    required this.version,
    required this.message,
    required this.ip,
    required this.location,
    required this.latencyMs,
    required this.queryMs,
  });

  factory BackupTestSide.fromJson(Map<String, dynamic> json) {
    return BackupTestSide(
      ok: json['ok'] == true,
      host: (json['host'] ?? '').toString(),
      database: (json['database'] ?? '').toString(),
      user: (json['user'] ?? '').toString(),
      tables: toInt(json['tables'], 0),
      version: (json['version'] ?? '').toString(),
      message: (json['message'] ?? '').toString(),
      ip: (json['ip'] ?? '').toString(),
      location: (json['location'] ?? '').toString(),
      latencyMs: toInt(json['latencyMs'], 0),
      queryMs: toInt(json['queryMs'], 0),
    );
  }
}

class BackupTestResult {
  final BackupTestSide? source;
  final BackupTestSide? target;

  const BackupTestResult({this.source, this.target});

  factory BackupTestResult.fromJson(Map<String, dynamic> json) {
    final source = json['source'];
    final target = json['target'];
    return BackupTestResult(
      source: source is Map
          ? BackupTestSide.fromJson(source.cast<String, dynamic>())
          : null,
      target: target is Map
          ? BackupTestSide.fromJson(target.cast<String, dynamic>())
          : null,
    );
  }
}

class BackupRunResult {
  final int tables;
  final int rows;
  final int durationMs;

  const BackupRunResult({
    required this.tables,
    required this.rows,
    required this.durationMs,
  });

  factory BackupRunResult.fromJson(Map<String, dynamic> json) =>
      BackupRunResult(
        tables: toInt(json['tables'], 0),
        rows: toInt(json['rows'], 0),
        durationMs: toInt(json['durationMs'], 0),
      );
}

class PageData {
  final int page;
  final int count;
  final int size;

  const PageData({required this.page, required this.count, required this.size});

  int get totalPages => count <= 0 ? 1 : ((count + size - 1) ~/ size);

  factory PageData.fromJson(
    Map<String, dynamic>? json,
    int fallbackPage,
    int fallbackSize,
  ) {
    if (json == null) {
      return PageData(page: fallbackPage, count: 0, size: fallbackSize);
    }
    return PageData(
      page: toInt(json['page'], fallbackPage),
      count: toInt(json['count'], 0),
      size: toInt(json['size'], fallbackSize),
    );
  }
}

double toDouble(dynamic value) {
  if (value == null) return 0;
  if (value is num) return value.toDouble();
  return double.tryParse(value.toString()) ?? 0;
}

int toInt(dynamic value, int fallback) {
  if (value is num) return value.toInt();
  return int.tryParse(value?.toString() ?? '') ?? fallback;
}
