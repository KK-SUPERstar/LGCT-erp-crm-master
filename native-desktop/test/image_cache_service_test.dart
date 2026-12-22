import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:idurar_erp_native/api_client.dart';
import 'package:idurar_erp_native/image_cache_service.dart';

class _FakeApi extends ApiClient {
  _FakeApi(this.payload, {this.fail = false, this.delay = Duration.zero});

  final Uint8List payload;
  bool fail;
  Duration delay;
  int presignCount = 0;
  int downloadCount = 0;
  int activeDownloads = 0;
  int maxActiveDownloads = 0;

  @override
  Future<PresignedStorageUrl> presignStorage({
    required String method,
    required String key,
    String variant = 'original',
  }) async {
    presignCount += 1;
    if (fail) throw ApiException('网络不可用');
    return PresignedStorageUrl(
      url: 'https://fake.tos.example/$key?variant=$variant',
      method: method,
      key: key,
      variant: variant,
      bucket: ApiClient.storageBucket,
      expiresIn: 300,
    );
  }

  @override
  Future<Uint8List> downloadFromUrl(String url) async {
    downloadCount += 1;
    activeDownloads += 1;
    if (activeDownloads > maxActiveDownloads) {
      maxActiveDownloads = activeDownloads;
    }
    try {
      if (delay > Duration.zero) await Future<void>.delayed(delay);
      if (fail) throw ApiException('网络不可用');
      return payload;
    } finally {
      activeDownloads -= 1;
    }
  }
}

void main() {
  late Directory temp;

  setUp(() {
    temp = Directory.systemTemp.createTempSync('idurar-image-cache-test-');
  });

  tearDown(() {
    try {
      temp.deleteSync(recursive: true);
    } catch (_) {}
  });

  test('首次下载后写入磁盘，重复读取不再请求签名或下载', () async {
    final api = _FakeApi(Uint8List.fromList(List.filled(64, 7)));
    final service = ImageCacheService(
      rootDirectory: temp,
      maxDiskBytes: 1024 * 1024,
    );
    const tenant = 'https://erp.example/api|user-a';

    final first = await service.load(
      api: api,
      tenantId: tenant,
      objectKey: 'product/2026/11/a.png',
    );
    expect(first, isNotNull);
    expect(api.presignCount, 1);
    expect(api.downloadCount, 1);

    final second = await service.load(
      api: api,
      tenantId: tenant,
      objectKey: 'product/2026/11/a.png',
    );
    expect(second, isNotNull);
    expect(api.presignCount, 1);
    expect(api.downloadCount, 1);

    final restarted = ImageCacheService(rootDirectory: temp);
    final fromDisk = await restarted.load(
      api: api,
      tenantId: tenant,
      objectKey: 'product/2026/11/a.png',
    );
    expect(fromDisk, isNotNull);
    expect(api.presignCount, 1);
    expect(api.downloadCount, 1);
  });

  test('不同账号或不同租户的对象不会共享缓存', () async {
    final api = _FakeApi(Uint8List.fromList(List.filled(64, 9)));
    final service = ImageCacheService(rootDirectory: temp);

    await service.load(
      api: api,
      tenantId: 'https://erp.example/api|user-a',
      objectKey: 'product/2026/11/shared.png',
    );
    await service.load(
      api: api,
      tenantId: 'https://erp.example/api|user-b',
      objectKey: 'product/2026/11/shared.png',
    );

    expect(api.presignCount, 2);
    expect(api.downloadCount, 2);
  });

  test('同一缓存标识的并发请求会合并为一次下载', () async {
    final api = _FakeApi(
      Uint8List.fromList(List.filled(64, 3)),
      delay: const Duration(milliseconds: 40),
    );
    final service = ImageCacheService(
      rootDirectory: temp,
      maxConcurrentDownloads: 4,
    );

    final results = await Future.wait(
      List.generate(
        6,
        (_) => service.load(
          api: api,
          tenantId: 'tenant-a',
          objectKey: 'product/2026/11/same.png',
        ),
      ),
    );

    expect(results.every((bytes) => bytes != null), isTrue);
    expect(api.presignCount, 1);
    expect(api.downloadCount, 1);
  });

  test('不同对象并发下载受最大并发数限制', () async {
    final api = _FakeApi(
      Uint8List.fromList(List.filled(32, 1)),
      delay: const Duration(milliseconds: 30),
    );
    final service = ImageCacheService(
      rootDirectory: temp,
      maxConcurrentDownloads: 2,
    );

    await Future.wait(
      List.generate(
        6,
        (index) => service.load(
          api: api,
          tenantId: 'tenant-a',
          objectKey: 'product/2026/11/$index.png',
        ),
      ),
    );

    expect(api.downloadCount, 6);
    expect(api.maxActiveDownloads, lessThanOrEqualTo(2));
  });

  test('磁盘缓存超过上限时按最旧访问时间淘汰', () async {
    final api = _FakeApi(Uint8List.fromList(List.filled(60, 2)));
    final service = ImageCacheService(
      rootDirectory: temp,
      maxDiskBytes: 100,
      maxConcurrentDownloads: 1,
    );

    for (var i = 0; i < 3; i++) {
      await service.load(
        api: api,
        tenantId: 'tenant-a',
        objectKey: 'product/2026/11/lru-$i.png',
      );
      await Future<void>.delayed(const Duration(milliseconds: 15));
    }

    final stats = await service.statsForTenant('tenant-a');
    expect(stats.fileCount, lessThan(3));
    expect(stats.bytes, lessThanOrEqualTo(100));
  });

  test('清理当前租户缓存不会影响其他租户', () async {
    final api = _FakeApi(Uint8List.fromList(List.filled(64, 5)));
    final service = ImageCacheService(rootDirectory: temp);

    await service.load(
      api: api,
      tenantId: 'tenant-a',
      objectKey: 'product/2026/11/a.png',
    );
    await service.load(
      api: api,
      tenantId: 'tenant-b',
      objectKey: 'product/2026/11/b.png',
    );

    await service.clearTenant('tenant-a');

    expect((await service.statsForTenant('tenant-a')).fileCount, 0);
    expect((await service.statsForTenant('tenant-b')).fileCount, 1);
  });

  test('断网时已有磁盘缓存仍可读出，不触发签名请求', () async {
    final payload = Uint8List.fromList(List.filled(64, 8));
    final online = _FakeApi(payload);
    final firstService = ImageCacheService(rootDirectory: temp);
    await firstService.load(
      api: online,
      tenantId: 'tenant-a',
      objectKey: 'product/2026/11/offline.png',
    );

    final offline = _FakeApi(payload, fail: true);
    final restarted = ImageCacheService(rootDirectory: temp);
    final bytes = await restarted.load(
      api: offline,
      tenantId: 'tenant-a',
      objectKey: 'product/2026/11/offline.png',
    );

    expect(bytes, isNotNull);
    expect(offline.presignCount, 0);
    expect(offline.downloadCount, 0);
  });
}
