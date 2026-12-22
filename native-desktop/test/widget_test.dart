import 'package:flutter_test/flutter_test.dart';
import 'package:idurar_erp_native/models.dart';

void main() {
  test('product parses stock and computes value', () {
    final product = Product.fromJson({
      '_id': 'p1',
      'name': '测试商品',
      'barcode': '6900000000000',
      'stock': '5.0000',
      'reserved': '1.0000',
      'costPrice': '2.50',
      'retailPrice': '9.90',
      'minStock': '3.0000',
    });

    expect(product.available, 4);
    expect(product.stockValue, 12.5);
    expect(product.isLowStock, isFalse);
  });

  test('inventory flow parses product object and operator', () {
    final flow = InventoryFlow.fromJson({
      '_id': 'f1',
      'type': 'out',
      'quantity': '2.0000',
      'sourceType': 'sale',
      'unitCost': '1.25',
      'date': '2026-11-20T13:00:28.737Z',
      'createdBy': {'name': '管理员'},
      'product': {'_id': 'p1', 'name': '测试商品'},
    });

    expect(flow.isInbound, isFalse);
    expect(flow.costAmount, 2.5);
    expect(flow.productId, 'p1');
    expect(flow.productName, '测试商品');
    expect(flow.operatorName, '管理员');
  });
}
