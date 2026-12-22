import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'image_cache_service.dart';
import 'theme.dart';

/// 商品缩略图统一走 [ImageCacheService]：
/// 内存 → 本地磁盘 → 后端签名 → TOS 256px WebP。
/// 组件本身不再直接请求原图，也不再自行维护签名 URL 缓存。
class ProductThumbnail extends StatefulWidget {
  const ProductThumbnail({
    super.key,
    required this.controller,
    required this.imageKey,
    this.size = 40,
    this.radius = 8,
    this.fallbackIcon = Icons.inventory_2_outlined,
    this.onTap,
    this.cache,
  });

  final AppController controller;
  final String imageKey;
  final double size;
  final double radius;
  final IconData fallbackIcon;
  final VoidCallback? onTap;
  final ImageCacheService? cache;

  @override
  State<ProductThumbnail> createState() => _ProductThumbnailState();
}

class _ProductThumbnailState extends State<ProductThumbnail> {
  Uint8List? _bytes;
  String? _cacheId;
  bool _loading = false;
  int _generation = 0;
  int _decodeRetries = 0;

  ImageCacheService get _cache => widget.cache ?? ImageCacheService.instance;

  String get _tenantId =>
      '${widget.controller.api.baseUrl}|'
      '${widget.controller.user?.id ?? 'anonymous'}';

  @override
  void initState() {
    super.initState();
    _resolve();
  }

  @override
  void didUpdateWidget(covariant ProductThumbnail oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.imageKey != widget.imageKey ||
        oldWidget.controller.api.baseUrl != widget.controller.api.baseUrl ||
        oldWidget.controller.user?.id != widget.controller.user?.id) {
      _bytes = null;
      _decodeRetries = 0;
      _resolve();
    }
  }

  Future<void> _resolve() async {
    final objectKey = widget.imageKey.trim();
    if (objectKey.isEmpty) {
      if (mounted) {
        setState(() {
          _bytes = null;
          _cacheId = null;
          _loading = false;
        });
      }
      return;
    }

    final id = _cache.cacheId(
      tenantId: _tenantId,
      objectKey: objectKey,
      variant: kThumbnailVariant,
    );
    final generation = ++_generation;
    if (mounted) {
      setState(() {
        _cacheId = id;
        _loading = true;
      });
    }

    Uint8List? bytes;
    try {
      bytes = await _cache.load(
        api: widget.controller.api,
        tenantId: _tenantId,
        objectKey: objectKey,
      );
    } catch (_) {
      bytes = null;
    }

    if (!mounted || generation != _generation) return;
    setState(() {
      _bytes = bytes;
      _loading = false;
    });
  }

  void _handleDecodeFailure() {
    final id = _cacheId;
    if (id == null) return;
    _cache.invalidate(id);
    if (!mounted) return;
    if (_decodeRetries >= 1) {
      setState(() => _bytes = null);
      return;
    }
    _decodeRetries += 1;
    setState(() {
      _bytes = null;
      _loading = true;
    });
    _resolve();
  }

  Widget _fallback() {
    return Container(
      width: widget.size,
      height: widget.size,
      color: AppColors.brandSoft,
      alignment: Alignment.center,
      child: _loading
          ? SizedBox(
              width: 14,
              height: 14,
              child: CircularProgressIndicator(
                strokeWidth: 1.8,
                color: AppColors.brand.withValues(alpha: 0.7),
              ),
            )
          : Icon(
              widget.fallbackIcon,
              size: widget.size * 0.46,
              color: AppColors.brand,
            ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bytes = _bytes;
    final cacheId = _cacheId;
    final decodeWidth =
        (widget.size * MediaQuery.devicePixelRatioOf(context)).round();
    return GestureDetector(
      onTap: widget.onTap,
      child: MouseRegion(
        cursor: widget.onTap == null
            ? MouseCursor.defer
            : SystemMouseCursors.click,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(widget.radius),
          child: SizedBox(
            width: widget.size,
            height: widget.size,
            child: bytes == null
                ? _fallback()
                : Image.memory(
                    bytes,
                    key: ValueKey(cacheId),
                    width: widget.size,
                    height: widget.size,
                    fit: BoxFit.cover,
                    cacheWidth: decodeWidth,
                    gaplessPlayback: true,
                    errorBuilder: (context, error, stackTrace) {
                      _handleDecodeFailure();
                      return _fallback();
                    },
                  ),
          ),
        ),
      ),
    );
  }
}
