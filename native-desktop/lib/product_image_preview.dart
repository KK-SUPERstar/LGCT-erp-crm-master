import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'image_cache_service.dart';
import 'theme.dart';

/// 点击商品大图时才调用：请求 original 规格签名，原图有独立的 256MB 缓存目录。
Future<void> showProductImagePreview(
  BuildContext context, {
  required AppController controller,
  required String imageKey,
}) async {
  final key = imageKey.trim();
  if (key.isEmpty) return;
  await showDialog<void>(
    context: context,
    barrierColor: Colors.black.withValues(alpha: 0.72),
    builder: (context) =>
        _ProductImagePreviewDialog(controller: controller, imageKey: key),
  );
}

class _ProductImagePreviewDialog extends StatefulWidget {
  const _ProductImagePreviewDialog({
    required this.controller,
    required this.imageKey,
  });

  final AppController controller;
  final String imageKey;

  @override
  State<_ProductImagePreviewDialog> createState() =>
      _ProductImagePreviewDialogState();
}

class _ProductImagePreviewDialogState
    extends State<_ProductImagePreviewDialog> {
  Uint8List? _bytes;
  String _error = '';
  bool _loading = true;

  String get _tenantId =>
      '${widget.controller.api.baseUrl}|'
      '${widget.controller.user?.id ?? 'anonymous'}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = '';
      _bytes = null;
    });
    try {
      final bytes = await ImageCacheService.originals.load(
        api: widget.controller.api,
        tenantId: _tenantId,
        objectKey: widget.imageKey,
        variant: 'original',
      );
      if (!mounted) return;
      setState(() {
        _bytes = bytes;
        _loading = false;
        if (bytes == null) _error = '原图加载失败';
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.toString();
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final screen = MediaQuery.sizeOf(context);
    final width = (screen.width * 0.82).clamp(320.0, 860.0).toDouble();
    final height = (screen.height * 0.82).clamp(320.0, 820.0).toDouble();
    return Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.all(24),
      child: Container(
        width: width,
        height: height,
        decoration: BoxDecoration(
          color: AppColors.navy,
          borderRadius: BorderRadius.circular(14),
        ),
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 8, 6),
              child: Row(
                children: [
                  const Icon(
                    Icons.image_outlined,
                    size: 18,
                    color: Colors.white70,
                  ),
                  const SizedBox(width: 8),
                  const Expanded(
                    child: Text(
                      '商品原图',
                      style: TextStyle(color: Colors.white, fontSize: 13.5),
                    ),
                  ),
                  IconButton(
                    onPressed: () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.close_rounded, color: Colors.white70),
                    tooltip: '关闭',
                  ),
                ],
              ),
            ),
            Expanded(
              child: _loading
                  ? const Center(
                      child: CircularProgressIndicator(color: Colors.white70),
                    )
                  : _error.isNotEmpty
                  ? Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.cloud_off_outlined,
                              size: 36,
                              color: Colors.white54,
                            ),
                            const SizedBox(height: 12),
                            Text(
                              _error,
                              textAlign: TextAlign.center,
                              style: const TextStyle(
                                color: Colors.white70,
                                fontSize: 13,
                                height: 1.5,
                              ),
                            ),
                            const SizedBox(height: 16),
                            OutlinedButton.icon(
                              onPressed: _load,
                              icon: const Icon(Icons.refresh_rounded, size: 16),
                              label: const Text('重试'),
                              style: OutlinedButton.styleFrom(
                                foregroundColor: Colors.white,
                                side: const BorderSide(color: Colors.white38),
                              ),
                            ),
                          ],
                        ),
                      ),
                    )
                  : InteractiveViewer(
                      minScale: 0.6,
                      maxScale: 4,
                      child: Center(
                        child: Image.memory(
                          _bytes!,
                          fit: BoxFit.contain,
                          cacheWidth:
                              (width * MediaQuery.devicePixelRatioOf(context))
                                  .round(),
                          gaplessPlayback: true,
                        ),
                      ),
                    ),
            ),
            if (_bytes != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 6, 16, 12),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    '原图独立缓存，不占用缩略图配额',
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.45),
                      fontSize: 11.5,
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
