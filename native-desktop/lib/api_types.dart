// 自动生成，请勿手改。
// 来源：openapi/openapi.json
// 重新生成：node scripts/gen-types.js

class Pagination {
  final num? page;
  final num? count;
  final num? size;

  const Pagination({
    this.page,
    this.count,
    this.size,
  });

  factory Pagination.fromJson(Map<String, dynamic> j) => Pagination(
    page: (j["page"] as num?),
    count: (j["count"] as num?),
    size: (j["size"] as num?),
  );
}

class EntityRef {
  final String? id;
  final String? name;
  final String? number;

  const EntityRef({
    this.id,
    this.name,
    this.number,
  });

  factory EntityRef.fromJson(Map<String, dynamic> j) => EntityRef(
    id: j["_id"] as String?,
    name: j["name"] as String?,
    number: j["number"] as String?,
  );
}

class SaleItemInput {
  final String? product;
  final String? barcode;
  final num? quantity;
  final num? price;

  const SaleItemInput({
    this.product,
    this.barcode,
    this.quantity,
    this.price,
  });

  factory SaleItemInput.fromJson(Map<String, dynamic> j) => SaleItemInput(
    product: j["product"] as String?,
    barcode: j["barcode"] as String?,
    quantity: (j["quantity"] as num?),
    price: (j["price"] as num?),
  );
}

class SaleItem {
  final String? product;
  final String? barcode;
  final String? name;
  final num? quantity;
  final num? price;
  final num? costPrice;
  final num? amount;

  const SaleItem({
    this.product,
    this.barcode,
    this.name,
    this.quantity,
    this.price,
    this.costPrice,
    this.amount,
  });

  factory SaleItem.fromJson(Map<String, dynamic> j) => SaleItem(
    product: j["product"] as String?,
    barcode: j["barcode"] as String?,
    name: j["name"] as String?,
    quantity: (j["quantity"] as num?),
    price: (j["price"] as num?),
    costPrice: (j["costPrice"] as num?),
    amount: (j["amount"] as num?),
  );
}

class InventoryItemInput {
  final String? barcode;
  final num? quantity;
  final String? name;
  final num? costPrice;
  final num? retailPrice;

  const InventoryItemInput({
    this.barcode,
    this.quantity,
    this.name,
    this.costPrice,
    this.retailPrice,
  });

  factory InventoryItemInput.fromJson(Map<String, dynamic> j) => InventoryItemInput(
    barcode: j["barcode"] as String?,
    quantity: (j["quantity"] as num?),
    name: j["name"] as String?,
    costPrice: (j["costPrice"] as num?),
    retailPrice: (j["retailPrice"] as num?),
  );
}

class Sale {
  final String? id;
  final String? number;
  final EntityRef? client;
  final String? date;
  final List<SaleItem>? items;
  final num? totalAmount;
  final num? totalCost;
  final num? grossProfit;
  final num? paidAmount;
  final num? settledAmount;
  final String? paymentStatus;
  final String? settlementStatus;
  final String? receivableStatus;
  final String? deliveryStatus;
  final String? status;

  const Sale({
    this.id,
    this.number,
    this.client,
    this.date,
    this.items,
    this.totalAmount,
    this.totalCost,
    this.grossProfit,
    this.paidAmount,
    this.settledAmount,
    this.paymentStatus,
    this.settlementStatus,
    this.receivableStatus,
    this.deliveryStatus,
    this.status,
  });

  factory Sale.fromJson(Map<String, dynamic> j) => Sale(
    id: j["_id"] as String?,
    number: j["number"] as String?,
    client: j["client"] as EntityRef?,
    date: j["date"] as String?,
    items: (j["items"] as List?)?.map((e) => SaleItem.fromJson(e as Map<String, dynamic>)).toList(),
    totalAmount: (j["totalAmount"] as num?),
    totalCost: (j["totalCost"] as num?),
    grossProfit: (j["grossProfit"] as num?),
    paidAmount: (j["paidAmount"] as num?),
    settledAmount: (j["settledAmount"] as num?),
    paymentStatus: j["paymentStatus"] as String?,
    settlementStatus: j["settlementStatus"] as String?,
    receivableStatus: j["receivableStatus"] as String?,
    deliveryStatus: j["deliveryStatus"] as String?,
    status: j["status"] as String?,
  );
}

class Product {
  final String? id;
  final String? name;
  final String? barcode;
  final num? stock;
  final num? costPrice;
  final num? retailPrice;
  final String? image;

  const Product({
    this.id,
    this.name,
    this.barcode,
    this.stock,
    this.costPrice,
    this.retailPrice,
    this.image,
  });

  factory Product.fromJson(Map<String, dynamic> j) => Product(
    id: j["_id"] as String?,
    name: j["name"] as String?,
    barcode: j["barcode"] as String?,
    stock: (j["stock"] as num?),
    costPrice: (j["costPrice"] as num?),
    retailPrice: (j["retailPrice"] as num?),
    image: j["image"] as String?,
  );
}

class Me {
  final String? id;
  final String? name;
  final String? email;
  final String? role;
  final List<String>? permissions;
  final List<ModuleName>? modules;

  const Me({
    this.id,
    this.name,
    this.email,
    this.role,
    this.permissions,
    this.modules,
  });

  factory Me.fromJson(Map<String, dynamic> j) => Me(
    id: j["_id"] as String?,
    name: j["name"] as String?,
    email: j["email"] as String?,
    role: j["role"] as String?,
    permissions: (j["permissions"] as List?)?.map((e) => String.fromJson(e as Map<String, dynamic>)).toList(),
    modules: (j["modules"] as List?)?.map((e) => ModuleName.fromJson(e as Map<String, dynamic>)).toList(),
  );
}

class LoginResult {
  final String? id;
  final String? name;
  final String? email;
  final String? role;
  final String? token;
  final List<ModuleName>? modules;
  final num? maxAge;

  const LoginResult({
    this.id,
    this.name,
    this.email,
    this.role,
    this.token,
    this.modules,
    this.maxAge,
  });

  factory LoginResult.fromJson(Map<String, dynamic> j) => LoginResult(
    id: j["_id"] as String?,
    name: j["name"] as String?,
    email: j["email"] as String?,
    role: j["role"] as String?,
    token: j["token"] as String?,
    modules: (j["modules"] as List?)?.map((e) => ModuleName.fromJson(e as Map<String, dynamic>)).toList(),
    maxAge: (j["maxAge"] as num?),
  );
}

class BulkFailure {
  final num? row;
  final String? barcode;
  final String? reason;

  const BulkFailure({
    this.row,
    this.barcode,
    this.reason,
  });

  factory BulkFailure.fromJson(Map<String, dynamic> j) => BulkFailure(
    row: (j["row"] as num?),
    barcode: j["barcode"] as String?,
    reason: j["reason"] as String?,
  );
}

class BulkResult {
  final num? successCount;
  final num? failCount;
  final num? autoCreatedProducts;
  final bool? partial;
  final List<BulkFailure>? failures;

  const BulkResult({
    this.successCount,
    this.failCount,
    this.autoCreatedProducts,
    this.partial,
    this.failures,
  });

  factory BulkResult.fromJson(Map<String, dynamic> j) => BulkResult(
    successCount: (j["successCount"] as num?),
    failCount: (j["failCount"] as num?),
    autoCreatedProducts: (j["autoCreatedProducts"] as num?),
    partial: (j["partial"] as bool?),
    failures: (j["failures"] as List?)?.map((e) => BulkFailure.fromJson(e as Map<String, dynamic>)).toList(),
  );
}

class ErrorResponse {
  final String? success;
  final Map<String, dynamic>? result;
  final String? message;
  final bool? jwtExpired;

  const ErrorResponse({
    this.success,
    this.result,
    this.message,
    this.jwtExpired,
  });

  factory ErrorResponse.fromJson(Map<String, dynamic> j) => ErrorResponse(
    success: j["success"] as String?,
    result: j["result"],
    message: j["message"] as String?,
    jwtExpired: (j["jwtExpired"] as bool?),
  );
}
