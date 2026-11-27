import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'api_client.dart';

const String kProductImageCacheVersion = '2';
const String kThumbnailVariant = 'thumbnail';
const int kDefaultImageCacheBytes = 512 * 1024 * 1024;

class ImageCacheException implements Exception {
  const ImageCacheException(this.message);

  final String message;

  @override
  String toString() => message;
}

class ImageCacheStats {
  const ImageCacheStats({
    required this.directory,
    required this.fileCount,
    required this.bytes,
    required this.maxBytes,
  });

  final String directory;
  final int fileCount;
  final int bytes;
  final int maxBytes;
}

class _MemoryEntry {
  const _MemoryEntry(this.bytes);

  final Uint8List bytes;
}

/// 统一的商品图片加载服务。
///
/// 读取顺序：内存 → 磁盘 → 签名 GET → 云端下载。
/// 内存与磁盘均以“租户 + 存储桶 + 对象 key + 规格 + 缓存版本”的哈希作为标识，
/// 短期签名 URL 只用于下载，绝不进入缓存键。
class ImageCacheService {
  ImageCacheService({
    Directory? rootDirectory,
    this.subdirectory = 'thumbs',
    this.maxDiskBytes = kDefaultImageCacheBytes,
    this.maxConcurrentDownloads = 4,
    this.memoryMaxBytes = 24 * 1024 * 1024,
    this.memoryMaxEntries = 96,
    this.fileExtension = '.thumb',
  }) : _rootOverride = rootDirectory;

  static ImageCacheService instance = ImageCacheService();

  /// 原图独立目录与配额，不与缩略图共享 512MB。
  static final ImageCacheService originals = ImageCacheService(
    subdirectory: 'originals',
    maxDiskBytes: 256 * 1024 * 1024,
    memoryMaxBytes: 64 * 1024 * 1024,
    memoryMaxEntries: 24,
    fileExtension: '.original',
  );

  final Directory? _rootOverride;
  final String subdirectory;
  final int maxDiskBytes;
  final int maxConcurrentDownloads;
  final int memoryMaxBytes;
  final int memoryMaxEntries;
  final String fileExtension;

  final Map<String, _MemoryEntry> _memory = {};
  final Map<String, Future<Uint8List?>> _inflight = {};
  final List<Completer<void>> _downloadQueue = [];
  final Map<String, DateTime> _touchTimes = {};
  int _memoryBytes = 0;
  int _activeDownloads = 0;
  int? _diskBytes;
  Future<void>? _trimTask;
  bool _initialized = false;

  String get directoryPath => _rootDirectory.path;

  Directory get _rootDirectory {
    final override = _rootOverride;
    if (override != null) return override;
    final localAppData = Platform.environment['LOCALAPPDATA']?.trim();
    if (localAppData != null && localAppData.isNotEmpty) {
      return Directory(
        '$localAppData${Platform.pathSeparator}IDURAR ERP Native'
        '${Platform.pathSeparator}image-cache'
        '${Platform.pathSeparator}$subdirectory',
      );
    }
    final appData = Platform.environment['APPDATA']?.trim();
    if (appData != null && appData.isNotEmpty) {
      return Directory(
        '$appData${Platform.pathSeparator}IDURAR ERP Native'
        '${Platform.pathSeparator}image-cache'
        '${Platform.pathSeparator}$subdirectory',
      );
    }
    return Directory(
      '${Directory.systemTemp.path}${Platform.pathSeparator}'
      'idurar_erp_image_cache${Platform.pathSeparator}$subdirectory',
    );
  }

  Future<void> _ensureInitialized() async {
    if (_initialized) return;
    _initialized = true;
    try {
      await _rootDirectory.create(recursive: true);
    } catch (_) {
      // 读缓存阶段允许失败，真正写入时还会再尝试创建目录。
    }
  }

  /// 租户目录标识：只由服务器地址与账号 id 组成，不包含 token。
  String tenantKey(String tenantId) => _hash('tenant|$tenantId');

  /// 可持久化的缓存标识，格式为“租户哈希|图片哈希”。
  String cacheId({
    required String tenantId,
    required String objectKey,
    required String variant,
    String bucket = ApiClient.storageBucket,
  }) {
    final tenant = tenantKey(tenantId);
    final image = _hash(
      'v$kProductImageCacheVersion|$bucket|$variant|$objectKey',
    );
    return '$tenant|$image';
  }

  /// 内存 → 磁盘 → 签名请求 → 云端下载。
  /// 命中内存或磁盘时不会调用 presign，也不会产生网络请求。
  Future<Uint8List?> load({
    required ApiClient api,
    required String tenantId,
    required String objectKey,
    String variant = kThumbnailVariant,
    String bucket = ApiClient.storageBucket,
  }) async {
    final key = objectKey.trim();
    if (key.isEmpty || tenantId.trim().isEmpty) return null;
    await _ensureInitialized();

    final tenant = tenantKey(tenantId);
    final imageHash = cacheId(
      tenantId: tenantId,
      objectKey: key,
      variant: variant,
      bucket: bucket,
    ).split('|').last;
    final id = '$tenant|$imageHash';

    final cachedMemory = _takeMemory(id);
    if (cachedMemory != null) return cachedMemory;

    final file = _cacheFile(tenant, imageHash);
    final diskBytes = await _readDisk(file);
    if (diskBytes != null) {
      _putMemory(id, diskBytes);
      _touch(file, id);
      return diskBytes;
    }

    final existing = _inflight[id];
    if (existing != null) return existing;

    final future = _loadFromNetwork(
      api: api,
      tenant: tenant,
      imageHash: imageHash,
      objectKey: key,
      variant: variant,
    ).whenComplete(() {
      _inflight.remove(id);
    });
    _inflight[id] = future;
    try {
      final bytes = await future;
      if (bytes != null) _putMemory(id, bytes);
      return bytes;
    } finally {
      if (identical(_inflight[id], future)) _inflight.remove(id);
    }
  }

  Future<Uint8List?> _loadFromNetwork({
    required ApiClient api,
    required String tenant,
    required String imageHash,
    required String objectKey,
    required String variant,
  }) async {
    await _acquireDownloadSlot();
    try {
      final signed = await api.presignStorage(
        method: 'GET',
        key: objectKey,
        variant: variant,
      );
      if (signed.url.isEmpty) {
        throw const ImageCacheException('未获取到图片预览地址');
      }
      final bytes = await api.downloadFromUrl(signed.url);
      if (bytes.isEmpty) {
        throw const ImageCacheException('云端返回了空图片');
      }
      await _writeDisk(_cacheFile(tenant, imageHash), bytes);
      return bytes;
    } finally {
      _releaseDownloadSlot();
    }
  }

  Future<void> _acquireDownloadSlot() async {
    if (_activeDownloads < maxConcurrentDownloads) {
      _activeDownloads += 1;
      return;
    }
    final waiter = Completer<void>();
    _downloadQueue.add(waiter);
    await waiter.future;
  }

  void _releaseDownloadSlot() {
    if (_downloadQueue.isNotEmpty) {
      _downloadQueue.removeAt(0).complete();
    } else if (_activeDownloads > 0) {
      _activeDownloads -= 1;
    }
  }

  File _cacheFile(String tenant, String imageHash) {
    return File(
      '${_rootDirectory.path}${Platform.pathSeparator}$tenant'
      '${Platform.pathSeparator}$imageHash$fileExtension',
    );
  }

  Future<Uint8List?> _readDisk(File file) async {
    try {
      if (!await file.exists()) return null;
      final bytes = await file.readAsBytes();
      if (bytes.isEmpty) {
        await file.delete();
        return null;
      }
      return bytes;
    } catch (_) {
      return null;
    }
  }

  Future<void> _writeDisk(File file, Uint8List bytes) async {
    File? temp;
    try {
      await file.parent.create(recursive: true);
      temp = File('${file.path}.${DateTime.now().microsecondsSinceEpoch}.tmp');
      await temp.writeAsBytes(bytes, flush: true);
      var previousBytes = 0;
      if (await file.exists()) {
        try {
          previousBytes = await file.length();
        } catch (_) {}
        await file.delete();
      }
      await temp.rename(file.path);
      temp = null;
      if (_diskBytes == null) {
        await _scanDiskBytes();
      } else {
        _diskBytes = _diskBytes! - previousBytes + bytes.length;
      }
      if (_diskBytes! > maxDiskBytes) unawaited(_trimToLimit());
    } catch (_) {
      // 磁盘写入失败不阻断图片显示，下一次仍会重新下载。
    } finally {
      if (temp != null) {
        try {
          await temp.delete();
        } catch (_) {}
      }
    }
  }

  void _touch(File file, String id) {
    final now = DateTime.now();
    final last = _touchTimes[id];
    if (last != null && now.difference(last) < const Duration(minutes: 5)) {
      return;
    }
    _touchTimes[id] = now;
    try {
      file.setLastModified(now);
    } catch (_) {}
  }

  Future<int> _scanDiskBytes() async {
    var total = 0;
    try {
      await _rootDirectory.create(recursive: true);
      await for (final entity in _rootDirectory.list(recursive: true)) {
        if (entity is File && entity.path.endsWith(fileExtension)) {
          try {
            total += await entity.length();
          } catch (_) {}
        }
      }
    } catch (_) {}
    _diskBytes = total;
    return total;
  }

  Future<void> _trimToLimit() async {
    final running = _trimTask;
    if (running != null) return running;
    final task = _doTrim();
    _trimTask = task;
    try {
      await task;
    } finally {
      _trimTask = null;
    }
  }

  Future<void> _doTrim() async {
    try {
      final files = <File>[];
      await for (final entity in _rootDirectory.list(recursive: true)) {
        if (entity is File && entity.path.endsWith(fileExtension)) {
          files.add(entity);
        }
      }
      var total = 0;
      final entries = <({File file, int size, DateTime modified})>[];
      for (final file in files) {
        try {
          final size = await file.length();
          total += size;
          entries.add((
            file: file,
            size: size,
            modified: await file.lastModified(),
          ));
        } catch (_) {}
      }
      if (total <= maxDiskBytes) {
        _diskBytes = total;
        return;
      }
      entries.sort((a, b) => a.modified.compareTo(b.modified));
      final target = maxDiskBytes * 9 ~/ 10;
      for (final entry in entries) {
        if (total <= target) break;
        try {
          await entry.file.delete();
          total -= entry.size;
        } catch (_) {}
      }
      _diskBytes = total;
    } catch (_) {}
  }

  Uint8List? _takeMemory(String id) {
    final entry = _memory.remove(id);
    if (entry == null) return null;
    _memory[id] = entry;
    return entry.bytes;
  }

  void _putMemory(String id, Uint8List bytes) {
    final previous = _memory.remove(id);
    if (previous != null) _memoryBytes -= previous.bytes.length;
    _memory[id] = _MemoryEntry(bytes);
    _memoryBytes += bytes.length;
    while (_memoryBytes > memoryMaxBytes || _memory.length > memoryMaxEntries) {
      final oldestKey = _memory.keys.first;
      final removed = _memory.remove(oldestKey);
      if (removed == null) break;
      _memoryBytes -= removed.bytes.length;
    }
  }

  Future<ImageCacheStats> statsForTenant(String tenantId) async {
    await _ensureInitialized();
    final tenant = tenantKey(tenantId);
    final dir = Directory('${_rootDirectory.path}${Platform.pathSeparator}$tenant');
    var count = 0;
    var bytes = 0;
    try {
      if (await dir.exists()) {
        await for (final entity in dir.list()) {
          if (entity is File && entity.path.endsWith(fileExtension)) {
            count += 1;
            bytes += await entity.length();
          }
        }
      }
    } catch (_) {}
    return ImageCacheStats(
      directory: dir.path,
      fileCount: count,
      bytes: bytes,
      maxBytes: maxDiskBytes,
    );
  }

  Future<void> clearTenant(String tenantId) async {
    final tenant = tenantKey(tenantId);
    _memory.removeWhere((id, _) => id.startsWith('$tenant|'));
    _diskBytes = null;
    try {
      final dir = Directory('${_rootDirectory.path}${Platform.pathSeparator}$tenant');
      if (await dir.exists()) await dir.delete(recursive: true);
    } catch (_) {}
  }

  Future<void> clearAll() async {
    _memory.clear();
    _memoryBytes = 0;
    _diskBytes = null;
    try {
      if (await _rootDirectory.exists()) {
        await _rootDirectory.delete(recursive: true);
      }
      await _rootDirectory.create(recursive: true);
    } catch (_) {}
  }

  void invalidate(String id) {
    _memory.remove(id);
    final separator = id.indexOf('|');
    if (separator <= 0) return;
    final file = _cacheFile(
      id.substring(0, separator),
      id.substring(separator + 1),
    );
    try {
      if (file.existsSync()) file.deleteSync();
    } catch (_) {}
    _diskBytes = null;
  }

  String _hash(String value) {
    var first = 0x811C9DC5;
    var second = 0x9E3779B9;
    for (final byte in utf8.encode(value)) {
      first = ((first ^ byte) * 0x01000193) & 0xFFFFFFFF;
      second = ((second ^ byte) * 0x85EBCA6B) & 0xFFFFFFFF;
    }
    return first.toRadixString(16).padLeft(8, '0') +
        second.toRadixString(16).padLeft(8, '0');
  }
}
