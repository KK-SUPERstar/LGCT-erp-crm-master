/// 数据模型：与服务端 JSON 一一对应，只保留 App 需要的字段

/// 产品
class Product {
  final String id;
  final String name;
  final String barcode;
  final String category;
  final String unit;
  final num stock;
  final num unitPrice; // 进价
  final num retailPrice; // 零售价
  final num costPrice;
  final num minStock; // 预警线
  final String description;

  Product({
    required this.id,
    required this.name,
    required this.barcode,
    required this.category,
    required this.unit,
    required this.stock,
    required this.unitPrice,
    required this.retailPrice,
    required this.costPrice,
    required this.minStock,
    required this.description,
  });

  factory Product.fromJson(Map<String, dynamic> j) => Product(
        id: j['_id']?.toString() ?? '',
        name: j['name']?.toString() ?? '',
        barcode: j['barcode']?.toString() ?? '',
        category: j['category']?.toString() ?? '',
        unit: j['unit']?.toString() ?? '',
        stock: _num(j['stock']),
        unitPrice: _num(j['unitPrice']),
        retailPrice: _num(j['retailPrice']),
        costPrice: _num(j['costPrice']),
        minStock: _num(j['minStock']),
        description: j['description']?.toString() ?? '',
      );

  bool get lowStock => minStock > 0 && stock <= minStock;

  Map<String, dynamic> toCreateJson() => {
        'name': name,
        'barcode': barcode,
        'category': category,
        'unit': unit,
        'unitPrice': unitPrice,
        'retailPrice': retailPrice,
        'costPrice': costPrice,
        'minStock': minStock,
        'description': description,
      };

  static num _num(dynamic v) {
    if (v == null) return 0;
    return v is num ? v : num.tryParse(v.toString()) ?? 0;
  }
}

/// 客户（销售单必选）
class Client {
  final String id;
  final String name;
  final String company;
  final String phone;
  Client({required this.id, required this.name, required this.company, required this.phone});

  factory Client.fromJson(Map<String, dynamic> j) => Client(
        id: j['_id']?.toString() ?? '',
        name: j['name']?.toString() ?? '',
        company: j['company']?.toString() ?? '',
        phone: j['phone']?.toString() ?? '',
      );
}

/// 销售单行项目
class SaleItem {
  String productId; // 服务端产品 _id
  String barcode;
  String name;
  num quantity;
  num price;
  num stock; // 添加时的可用库存快照（仅 App 展示用，提交不上送）
  num costPrice; // 服务端成本快照（详情页算毛利用）
  num serverAmount; // 服务端落库的小计（detail 用，避免浮点误差）

  SaleItem({
    required this.productId,
    required this.barcode,
    required this.name,
    required this.quantity,
    required this.price,
    this.stock = 0,
    this.costPrice = 0,
    this.serverAmount = 0,
  });

  num get amount => quantity * price;
  Map<String, dynamic> toJson() => {
        'product': productId,
        'barcode': barcode,
        'name': name,
        'quantity': quantity,
        'price': price,
      };
}

/// 销售单（列表 / 详情共用）
class Sale {
  final String id;
  final int number;
  final String clientName;
  final String clientId;
  final String date;
  final num totalAmount;
  final num totalCost;
  final num grossProfit;
  final num paidAmount;
  final String paymentStatus; // unpaid / partially / paid
  final String status; // confirmed / cancelled
  final String note;
  final List<SaleItem> items;

  Sale({
    required this.id,
    required this.number,
    required this.clientName,
    this.clientId = '',
    required this.date,
    required this.totalAmount,
    this.totalCost = 0,
    this.grossProfit = 0,
    this.paidAmount = 0,
    this.paymentStatus = 'unpaid',
    this.status = 'confirmed',
    required this.note,
    required this.items,
  });

  /// 待收金额
  num get outstanding {
    final v = totalAmount - paidAmount;
    return v > 0 ? v : 0;
  }

  bool get cancelled => status == 'cancelled';

  factory Sale.fromJson(Map<String, dynamic> j) {
    final c = j['client'];
    String clientName = '';
    String clientId = '';
    if (c is Map) {
      clientName = c['name']?.toString() ?? '';
      clientId = c['_id']?.toString() ?? '';
    } else if (c != null) {
      clientId = c.toString();
    }
    final items = <SaleItem>[];
    final rawItems = j['items'];
    if (rawItems is List) {
      for (final it in rawItems) {
        if (it is Map) {
          final prod = it['product'];
          items.add(SaleItem(
            productId: prod is Map ? prod['_id']?.toString() ?? '' : it['product']?.toString() ?? '',
            barcode: it['barcode']?.toString() ?? '',
            name: it['name']?.toString() ?? (prod is Map ? prod['name']?.toString() ?? '' : ''),
            quantity: Product._num(it['quantity']),
            price: Product._num(it['price']),
            costPrice: Product._num(it['costPrice']),
            serverAmount: Product._num(it['amount']),
          ));
        }
      }
    }
    return Sale(
      id: j['_id']?.toString() ?? '',
      number: Product._num(j['number']).toInt(),
      clientName: clientName,
      clientId: clientId,
      date: j['date']?.toString() ?? '',
      totalAmount: Product._num(j['totalAmount']),
      totalCost: Product._num(j['totalCost']),
      grossProfit: Product._num(j['grossProfit']),
      paidAmount: Product._num(j['paidAmount']),
      paymentStatus: j['paymentStatus']?.toString() ?? 'unpaid',
      status: j['status']?.toString() ?? 'confirmed',
      note: j['note']?.toString() ?? '',
      items: items,
    );
  }
}

/// 库存流水
class Inventory {
  final String id;
  final String type; // in / out
  final String productName;
  final num quantity;
  final String date;
  final String note;

  Inventory({
    required this.id,
    required this.type,
    required this.productName,
    required this.quantity,
    required this.date,
    required this.note,
  });

  factory Inventory.fromJson(Map<String, dynamic> j) {
    final prod = j['product'];
    return Inventory(
      id: j['_id']?.toString() ?? '',
      type: j['type']?.toString() ?? '',
      productName: prod is Map ? prod['name']?.toString() ?? '' : '',
      quantity: Product._num(j['quantity']),
      date: j['date']?.toString() ?? '',
      note: j['note']?.toString() ?? '',
    );
  }
}

/// 员工账号
class Staff {
  final String id;
  final String name;
  final String email;
  final String role;
  final bool enabled;

  Staff({required this.id, required this.name, required this.email, required this.role, required this.enabled});

  factory Staff.fromJson(Map<String, dynamic> j) {
    final r = j['role'];
    return Staff(
      id: j['_id']?.toString() ?? '',
      name: j['name']?.toString() ?? '',
      email: j['email']?.toString() ?? '',
      role: r is List ? r.join(',') : r?.toString() ?? '',
      enabled: j['enabled'] == true,
    );
  }
}

/// 供应商（采购单）
class Supplier {
  final String id;
  final String name;
  final String company;
  final String phone;
  Supplier({required this.id, required this.name, required this.company, required this.phone});

  factory Supplier.fromJson(Map<String, dynamic> j) => Supplier(
        id: j['_id']?.toString() ?? '',
        name: j['name']?.toString() ?? '',
        company: j['company']?.toString() ?? '',
        phone: j['phone']?.toString() ?? '',
      );
}

/// 采购单行项目
class PurchaseItem {
  final String productId;
  final String barcode;
  final String name;
  final String unit;
  final num quantity;
  final num costPrice;
  final num amount;
  final num currentStock; // 商品当前库存（详情页参考）

  PurchaseItem({
    required this.productId,
    required this.barcode,
    required this.name,
    this.unit = '',
    required this.quantity,
    required this.costPrice,
    required this.amount,
    this.currentStock = 0,
  });

  factory PurchaseItem.fromJson(Map<String, dynamic> j) {
    final prod = j['product'];
    final p = prod is Map ? prod : const {};
    final qty = Product._num(j['quantity']);
    final cost = Product._num(j['costPrice']);
    return PurchaseItem(
      productId: p['_id']?.toString() ?? (prod is String ? prod : ''),
      barcode: j['barcode']?.toString() ?? p['barcode']?.toString() ?? '',
      name: j['name']?.toString() ?? p['name']?.toString() ?? '',
      unit: p['unit']?.toString() ?? '',
      quantity: qty,
      costPrice: cost,
      amount: j['amount'] != null ? Product._num(j['amount']) : qty * cost,
      currentStock: Product._num(p['stock']),
    );
  }
}

/// 采购单
class Purchase {
  final String id;
  final int number;
  final String supplierName;
  final String supplierId;
  final String date;
  final num totalAmount;
  final String note;
  final List<PurchaseItem> items;

  Purchase({
    required this.id,
    required this.number,
    required this.supplierName,
    this.supplierId = '',
    required this.date,
    required this.totalAmount,
    required this.note,
    this.items = const [],
  });

  factory Purchase.fromJson(Map<String, dynamic> j) {
    final s = j['supplier'];
    final items = <PurchaseItem>[];
    final rawItems = j['items'];
    if (rawItems is List) {
      for (final it in rawItems) {
        if (it is Map<String, dynamic>) items.add(PurchaseItem.fromJson(it));
      }
    }
    return Purchase(
      id: j['_id']?.toString() ?? '',
      number: Product._num(j['number']).toInt(),
      supplierName: s is Map ? s['name']?.toString() ?? '' : '',
      supplierId: s is Map ? s['_id']?.toString() ?? '' : (s?.toString() ?? ''),
      date: j['date']?.toString() ?? '',
      totalAmount: Product._num(j['totalAmount']),
      note: j['note']?.toString() ?? '',
      items: items,
    );
  }
}
