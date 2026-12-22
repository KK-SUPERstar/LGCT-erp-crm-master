import 'package:flutter_test/flutter_test.dart';
import 'package:idurar_erp_native/api_client.dart';
import 'package:idurar_erp_native/app_controller.dart';
import 'package:idurar_erp_native/sales_pos_view.dart';
import 'package:idurar_erp_native/theme.dart';
import 'package:material_ui/material_ui.dart';

class _FakeApi extends ApiClient {
  double stock = 5;
  bool failCheckout = false;

  @override
  Future<Map<String, dynamic>> getJson(
    String path, {
    Map<String, String>? query,
    Duration timeout = const Duration(seconds: 20),
  }) async {
    if (path == 'product/list') {
      return {
        'result': [
          {
            '_id': 'fanta',
            'name': '芬达橙味汽水 330ml',
            'barcode': '6900000000001',
            'stock': stock,
            'reserved': 0,
            'retailPrice': 3.5,
          },
          {
            '_id': 'slipper',
            'name': '家居拖鞋 软底',
            'barcode': '6900000000002',
            'stock': 0,
            'reserved': 0,
            'retailPrice': 12,
          },
        ],
      };
    }
    if (path == 'client/listAll') {
      return {
        'result': [
          {'_id': 'walkin', 'name': '散客'},
        ],
      };
    }
    if (path == 'paymentmode/listAll') {
      return {
        'result': [
          {'_id': 'cash', 'name': '现金', 'enabled': true},
        ],
      };
    }
    return {'result': <dynamic>[]};
  }

  @override
  Future<Map<String, dynamic>> postJson(
    String path, {
    Map<String, dynamic>? body,
    Duration timeout = const Duration(seconds: 20),
  }) async {
    if (path == 'sale/create' && failCheckout) {
      throw ApiException('商品「芬达橙味汽水 330ml」库存不足，当前 0，需要 1');
    }
    return {'result': <String, dynamic>{}};
  }
}

void main() {
  testWidgets('POS 购物车按可用库存拦截并禁用结账', (tester) async {
    final api = _FakeApi();
    final controller = AppController(api: api);
    await tester.binding.setSurfaceSize(const Size(1400, 900));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: Scaffold(body: SalesPosView(controller: controller)),
      ),
    );
    await tester.pumpAndSettle();

    // 无可用库存的商品卡片不可加入购物车。
    await tester.tap(find.text('家居拖鞋 软底'));
    await tester.pump();
    expect(find.textContaining('购物车为空'), findsOneWidget);

    // 库存 5 的商品最多加入 5 件，第 6 次点击被拦截。
    for (var i = 0; i < 5; i++) {
      await tester.tap(find.text('芬达橙味汽水 330ml').first);
      await tester.pump();
    }
    expect(find.text('可用 5'), findsOneWidget);

    await tester.tap(find.text('芬达橙味汽水 330ml').first);
    await tester.pump();
    expect(find.textContaining('不能继续增加'), findsOneWidget);

    // 数量等于可用库存时仍可结账。
    final checkout = find.widgetWithText(FilledButton, '结账');
    expect(tester.widget<FilledButton>(checkout).onPressed, isNotNull);

    // 模拟并发销售把库存扣到 0，后端拒绝后前端刷新并立即禁用结账。
    api.stock = 0;
    api.failCheckout = true;
    await tester.tap(checkout);
    await tester.pumpAndSettle();

    expect(find.textContaining('无可用库存'), findsWidgets);
    expect(tester.widget<FilledButton>(checkout).onPressed, isNull);
  });
}
