import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:idurar_erp_native/api_client.dart';
import 'package:idurar_erp_native/app_controller.dart';
import 'package:idurar_erp_native/detail_sheet.dart';
import 'package:idurar_erp_native/image_cache_service.dart';
import 'package:idurar_erp_native/models.dart';
import 'package:idurar_erp_native/product_thumbnail.dart';
import 'package:idurar_erp_native/product_view.dart';
import 'package:idurar_erp_native/sales_pos_view.dart';
import 'package:idurar_erp_native/theme.dart';
import 'package:material_ui/material_ui.dart';

class _FakeImageCache extends ImageCacheService {
  @override
  Future<Uint8List?> load({
    required ApiClient api,
    required String tenantId,
    required String objectKey,
    String variant = kThumbnailVariant,
    String bucket = ApiClient.storageBucket,
  }) async => null;
}

class _FakeApi extends ApiClient {
  _FakeApi({this.posImage = ''});

  final String posImage;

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
            '_id': 'p-image',
            'name': '芬达橙味汽水 330ml 罐装',
            'barcode': '6901230956409',
            'category': '饮料',
            'stock': 5,
            'reserved': 0,
            'retailPrice': 3.5,
            'image': posImage,
          },
        ],
      };
    }
    return {'result': <dynamic>[]};
  }

  @override
  Future<PresignedStorageUrl> presignStorage({
    required String method,
    required String key,
    String variant = 'original',
  }) async => PresignedStorageUrl(
    url: '',
    method: method,
    key: key,
    variant: variant,
    bucket: ApiClient.storageBucket,
    expiresIn: 0,
  );
}

Product _product({String image = ''}) => Product(
  id: 'p-image',
  name: '芬达橙味汽水 330ml 罐装',
  barcode: '6901230956409',
  category: '饮料',
  stock: 5,
  reserved: 0,
  costPrice: 2.77,
  retailPrice: 3.5,
  minStock: 0,
  image: image,
);

void main() {
  setUp(() => ImageCacheService.instance = _FakeImageCache());

  testWidgets('新增商品弹窗包含商品图片上传区域', (tester) async {
    final controller = AppController(api: _FakeApi());
    controller.products = [_product()];
    await tester.binding.setSurfaceSize(const Size(1400, 900));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: Scaffold(body: ProductView(controller: controller)),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('新增商品'));
    await tester.pumpAndSettle();

    expect(find.text('商品图片'), findsOneWidget);
    expect(find.text('选择图片'), findsOneWidget);
    expect(find.textContaining('支持 JPG / PNG / WebP / GIF / BMP'), findsOneWidget);
    expect(find.text('创建商品'), findsOneWidget);
  });

  testWidgets('商品档案列表、右侧档案与前台收银均渲染商品缩略图', (tester) async {
    final controller = AppController(
      api: _FakeApi(posImage: 'product/2026/11/ui-test.png'),
    );
    final product = _product(image: 'product/2026/11/ui-test.png');
    controller.products = [product];
    await tester.binding.setSurfaceSize(const Size(1400, 900));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: Scaffold(body: ProductView(controller: controller)),
      ),
    );
    await tester.pumpAndSettle();
    final rowThumb = tester.widget<ProductThumbnail>(
      find.descendant(
        of: find.byType(ProductView),
        matching: find.byType(ProductThumbnail),
      ).first,
    );
    expect(rowThumb.imageKey, product.image);
    expect(rowThumb.size, 34);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: Scaffold(
          body: Builder(
            builder: (context) => FilledButton(
              onPressed: () =>
                  showProductSheet(context, product, controller: controller),
              child: const Text('打开档案'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开档案'));
    await tester.pumpAndSettle();
    final sheetThumb = tester.widget<ProductThumbnail>(
      find.byType(ProductThumbnail).first,
    );
    expect(sheetThumb.imageKey, product.image);
    expect(sheetThumb.size, 64);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: Scaffold(body: SalesPosView(controller: controller)),
      ),
    );
    await tester.pumpAndSettle();
    final posThumbs = tester
        .widgetList<ProductThumbnail>(find.byType(ProductThumbnail))
        .where((thumb) => thumb.size == 44)
        .toList();
    expect(posThumbs, isNotEmpty);
    expect(posThumbs.first.imageKey, product.image);
  });
}
