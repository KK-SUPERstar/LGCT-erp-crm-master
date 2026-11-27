import 'dart:io';
import 'dart:math';

import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'models.dart';
import 'product_image_preview.dart';
import 'product_thumbnail.dart';
import 'theme.dart';
import 'windows_image_picker.dart';

Future<MutationResult?> showProductEditorDialog(
  BuildContext context, {
  required AppController controller,
  Product? product,
}) {
  return showDialog<MutationResult>(
    context: context,
    barrierDismissible: false,
    builder: (context) =>
        _ProductEditorDialog(controller: controller, product: product),
  );
}

class _ProductEditorDialog extends StatefulWidget {
  const _ProductEditorDialog({required this.controller, this.product});

  final AppController controller;
  final Product? product;

  @override
  State<_ProductEditorDialog> createState() => _ProductEditorDialogState();
}

class _ProductEditorDialogState extends State<_ProductEditorDialog> {
  late final TextEditingController _name;
  late final TextEditingController _barcode;
  late final TextEditingController _category;
  late final TextEditingController _unit;
  late final TextEditingController _minStock;
  late final TextEditingController _costPrice;
  late final TextEditingController _retailPrice;
  late final TextEditingController _description;

  String? _error;
  bool _saving = false;
  String _imageKey = '';
  String? _imageError;
  bool _uploadingImage = false;
  String? _uploadingName;

  bool get _isEdit => widget.product != null;

  @override
  void initState() {
    super.initState();
    final product = widget.product;
    _name = TextEditingController(text: product?.name ?? '');
    _barcode = TextEditingController(text: product?.barcode ?? '');
    _category = TextEditingController(text: product?.category ?? '');
    _unit = TextEditingController(
      text: product?.unit.isNotEmpty == true ? product!.unit : '件',
    );
    _minStock = TextEditingController(
      text: product == null ? '0' : _plain(product.minStock),
    );
    _costPrice = TextEditingController(
      text: product == null ? '0.00' : product.costPrice.toStringAsFixed(2),
    );
    _retailPrice = TextEditingController(
      text: product == null ? '0.00' : product.retailPrice.toStringAsFixed(2),
    );
    _description = TextEditingController(text: product?.description ?? '');
    _imageKey = product?.image ?? '';
  }

  String _plain(double value) {
    return value == value.roundToDouble()
        ? value.toStringAsFixed(0)
        : value.toString();
  }

  @override
  void dispose() {
    _name.dispose();
    _barcode.dispose();
    _category.dispose();
    _unit.dispose();
    _minStock.dispose();
    _costPrice.dispose();
    _retailPrice.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _pickImage() async {
    if (_saving || _uploadingImage) return;
    String? path;
    try {
      path = await pickWindowsImageFile();
    } catch (error) {
      if (!mounted) return;
      setState(() => _imageError = '打开图片选择器失败：$error');
      return;
    }
    if (path == null || path.isEmpty) return;

    final fileName = path.split(RegExp(r'[\\/]')).last;
    final extension = _extensionOf(fileName);
    if (!_imageExtensions.contains(extension)) {
      setState(() => _imageError = '仅支持 JPG、PNG、WebP、GIF、BMP 格式的商品图片');
      return;
    }

    final file = File(path);
    int size;
    try {
      size = await file.length();
    } catch (error) {
      if (!mounted) return;
      setState(() => _imageError = '无法读取所选图片：$error');
      return;
    }
    if (size <= 0) {
      setState(() => _imageError = '所选图片为空，请重新选择');
      return;
    }
    if (size > 10 * 1024 * 1024) {
      setState(() => _imageError = '商品图片不能超过 10 MB');
      return;
    }

    setState(() {
      _uploadingImage = true;
      _uploadingName = fileName;
      _imageError = null;
    });

    try {
      final key = _buildImageObjectKey(extension);
      final presign = await widget.controller.api.presignStorage(
        method: 'PUT',
        key: key,
      );
      if (presign.url.isEmpty ||
          presign.method.toUpperCase() != 'PUT' ||
          presign.key.isEmpty) {
        throw ApiException('预签名接口返回的内容不完整');
      }
      final bytes = await file.readAsBytes();
      await widget.controller.api.uploadToPresignedUrl(
        url: presign.url,
        bytes: bytes,
      );
      if (!mounted) return;
      setState(() {
        _imageKey = presign.key;
        _imageError = null;
      });
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('商品图片上传成功')));
    } on ApiException catch (error) {
      if (mounted) setState(() => _imageError = error.message);
    } catch (error) {
      if (mounted) setState(() => _imageError = '商品图片上传失败：$error');
    } finally {
      if (mounted) {
        setState(() {
          _uploadingImage = false;
          _uploadingName = null;
        });
      }
    }
  }

  static const _imageExtensions = {'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'};

  String _extensionOf(String fileName) {
    final dot = fileName.lastIndexOf('.');
    if (dot < 0 || dot == fileName.length - 1) return '';
    return fileName
        .substring(dot + 1)
        .toLowerCase()
        .replaceAll(RegExp(r'[^a-z0-9]'), '');
  }

  String _buildImageObjectKey(String extension) {
    final now = DateTime.now();
    final month = now.month.toString().padLeft(2, '0');
    return 'product/${now.year}/$month/${_uuidV4()}.$extension';
  }

  String _uuidV4() {
    final random = Random.secure();
    final bytes = List<int>.generate(16, (_) => random.nextInt(256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    final hex = bytes
        .map((byte) => byte.toRadixString(16).padLeft(2, '0'))
        .join();
    return '${hex.substring(0, 8)}-'
        '${hex.substring(8, 12)}-'
        '${hex.substring(12, 16)}-'
        '${hex.substring(16, 20)}-'
        '${hex.substring(20)}';
  }

  void _removeImage() {
    if (_saving || _uploadingImage) return;
    setState(() {
      _imageKey = '';
      _imageError = null;
    });
  }

  Future<void> _submit() async {
    if (_uploadingImage) {
      setState(() => _error = '商品图片仍在上传，请等待上传完成');
      return;
    }
    final name = _name.text.trim();
    if (name.isEmpty) {
      setState(() => _error = '请输入商品名称');
      return;
    }
    final minStock = _number(_minStock.text);
    final costPrice = _number(_costPrice.text);
    final retailPrice = _number(_retailPrice.text);
    if (minStock == null || costPrice == null || retailPrice == null) {
      setState(() => _error = '安全库存、成本价、零售价必须是有效数字');
      return;
    }
    if (minStock < 0 || costPrice < 0 || retailPrice < 0) {
      setState(() => _error = '数量与价格不能为负数');
      return;
    }
    final unit = _unit.text.trim().isEmpty ? '件' : _unit.text.trim();

    setState(() {
      _saving = true;
      _error = null;
    });
    final result = _isEdit
        ? await widget.controller.updateProduct(
            product: widget.product!,
            name: name,
            barcode: _barcode.text,
            category: _category.text,
            unit: unit,
            minStock: minStock,
            costPrice: costPrice,
            retailPrice: retailPrice,
            description: _description.text,
            image: _imageKey.trim(),
          )
        : await widget.controller.createProduct(
            name: name,
            barcode: _barcode.text,
            category: _category.text,
            unit: unit,
            minStock: minStock,
            costPrice: costPrice,
            retailPrice: retailPrice,
            description: _description.text,
            image: _imageKey.trim(),
          );
    if (!mounted) return;
    if (!result.ok) {
      setState(() {
        _saving = false;
        _error = result.message;
      });
      return;
    }
    Navigator.of(context).pop(result);
  }

  double? _number(String raw) {
    return double.tryParse(raw.trim().replaceAll(',', ''));
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      insetPadding: const EdgeInsets.symmetric(horizontal: 32, vertical: 24),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: SizedBox(
        width: 640,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _Header(
              title: _isEdit ? '编辑商品' : '新增商品',
              subtitle: _isEdit ? 'PRODUCT EDIT' : 'PRODUCT CREATE',
              onClose: _saving || _uploadingImage
                  ? null
                  : () => Navigator.of(context).pop(),
            ),
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(24, 20, 24, 18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_error != null) ...[
                      _ErrorStrip(message: _error!),
                      const SizedBox(height: 14),
                    ],
                    _FieldLabel('商品名称', isRequired: true),
                    TextField(
                      controller: _name,
                      autofocus: true,
                      enabled: !_saving,
                      decoration: const InputDecoration(
                        hintText: '例如：芬达橙味汽水 330ml 罐装',
                      ),
                    ),
                    const SizedBox(height: 16),
                    _FieldLabel('商品图片'),
                    _ProductImagePicker(
                      controller: widget.controller,
                      imageKey: _imageKey,
                      uploading: _uploadingImage,
                      uploadingName: _uploadingName,
                      error: _imageError,
                      enabled: !_saving,
                      onPick: _pickImage,
                      onRemove: _removeImage,
                    ),
                    const SizedBox(height: 16),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _FieldLabel('条码'),
                              TextField(
                                controller: _barcode,
                                enabled: !_saving,
                                decoration: const InputDecoration(
                                  hintText: '6901230956409',
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _FieldLabel('分类'),
                              TextField(
                                controller: _category,
                                enabled: !_saving,
                                decoration: const InputDecoration(
                                  hintText: '饮料 / 日用百货',
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 14),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _FieldLabel('单位'),
                              TextField(
                                controller: _unit,
                                enabled: !_saving,
                                decoration: const InputDecoration(
                                  hintText: '件',
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _FieldLabel('安全库存'),
                              TextField(
                                controller: _minStock,
                                enabled: !_saving,
                                keyboardType:
                                    const TextInputType.numberWithOptions(
                                      decimal: true,
                                    ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 14),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _FieldLabel('成本价'),
                              TextField(
                                controller: _costPrice,
                                enabled: !_saving,
                                keyboardType:
                                    const TextInputType.numberWithOptions(
                                      decimal: true,
                                    ),
                                decoration: const InputDecoration(
                                  prefixText: '¥ ',
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _FieldLabel('零售价'),
                              TextField(
                                controller: _retailPrice,
                                enabled: !_saving,
                                keyboardType:
                                    const TextInputType.numberWithOptions(
                                      decimal: true,
                                    ),
                                decoration: const InputDecoration(
                                  prefixText: '¥ ',
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Text(
                      _isEdit
                          ? '修改成本价或零售价会提交价格审核，审核通过后才正式生效。'
                          : '新商品库存从 0 开始，创建后可在仓库管理中登记入库。',
                      style: const TextStyle(
                        fontSize: 10.5,
                        color: AppColors.faint,
                      ),
                    ),
                    const SizedBox(height: 14),
                    _FieldLabel('描述'),
                    TextField(
                      controller: _description,
                      enabled: !_saving,
                      maxLines: 2,
                      decoration: const InputDecoration(
                        hintText: '规格、口味、包装或其他说明',
                      ),
                    ),
                  ],
                ),
              ),
            ),
            _Footer(
              saving: _saving,
              uploading: _uploadingImage,
              isEdit: _isEdit,
              onCancel: () => Navigator.of(context).pop(),
              onSubmit: _submit,
            ),
          ],
        ),
      ),
    );
  }
}

class _ProductImagePicker extends StatelessWidget {
  const _ProductImagePicker({
    required this.controller,
    required this.imageKey,
    required this.uploading,
    required this.uploadingName,
    required this.error,
    required this.enabled,
    required this.onPick,
    required this.onRemove,
  });

  final AppController controller;
  final String imageKey;
  final bool uploading;
  final String? uploadingName;
  final String? error;
  final bool enabled;
  final VoidCallback onPick;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final hasImage = imageKey.trim().isNotEmpty;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(9),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ProductThumbnail(
            controller: controller,
            imageKey: imageKey,
            size: 84,
            radius: 10,
            fallbackIcon: Icons.add_photo_alternate_outlined,
            onTap: hasImage
                ? () => showProductImagePreview(
                    context,
                    controller: controller,
                    imageKey: imageKey,
                  )
                : null,
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  uploading
                      ? '正在上传${uploadingName == null ? '商品图片' : '「$uploadingName」'}…'
                      : hasImage
                      ? '商品图片已上传，保存后关联到商品档案'
                      : '用于商品档案和前台收银展示，建议使用正方形图片',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 11,
                    color: AppColors.muted,
                    height: 1.5,
                  ),
                ),
                if (uploading) ...[
                  const SizedBox(height: 8),
                  const LinearProgressIndicator(minHeight: 3),
                ],
                if (error != null) ...[
                  const SizedBox(height: 6),
                  Text(
                    error!,
                    style: const TextStyle(
                      fontSize: 10.5,
                      color: AppColors.danger,
                      height: 1.4,
                    ),
                  ),
                ],
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    OutlinedButton.icon(
                      onPressed: enabled && !uploading ? onPick : null,
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 31),
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        textStyle: const TextStyle(fontSize: 11),
                      ),
                      icon: const Icon(Icons.image_outlined, size: 15),
                      label: Text(hasImage ? '更换图片' : '选择图片'),
                    ),
                    if (hasImage)
                      TextButton.icon(
                        onPressed: enabled && !uploading ? onRemove : null,
                        style: TextButton.styleFrom(
                          minimumSize: const Size(0, 31),
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                          foregroundColor: AppColors.danger,
                          textStyle: const TextStyle(fontSize: 11),
                        ),
                        icon: const Icon(
                          Icons.delete_outline_rounded,
                          size: 15,
                        ),
                        label: const Text('移除'),
                      ),
                  ],
                ),
                const SizedBox(height: 2),
                const Text(
                  '支持 JPG / PNG / WebP / GIF / BMP，最大 10 MB',
                  style: TextStyle(fontSize: 9.5, color: AppColors.faint),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({
    required this.title,
    required this.subtitle,
    required this.onClose,
  });

  final String title;
  final String subtitle;
  final VoidCallback? onClose;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 18, 14, 15),
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              color: AppColors.brandSoft,
              borderRadius: BorderRadius.circular(8),
            ),
            child: const Icon(
              Icons.sell_outlined,
              size: 18,
              color: AppColors.brand,
            ),
          ),
          const SizedBox(width: 11),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  subtitle,
                  style: const TextStyle(
                    fontSize: 10,
                    letterSpacing: 1.2,
                    color: AppColors.faint,
                  ),
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: '关闭',
            onPressed: onClose,
            icon: const Icon(
              Icons.close_rounded,
              size: 20,
              color: AppColors.muted,
            ),
          ),
        ],
      ),
    );
  }
}

class _Footer extends StatelessWidget {
  const _Footer({
    required this.saving,
    required this.uploading,
    required this.isEdit,
    required this.onCancel,
    required this.onSubmit,
  });

  final bool saving;
  final bool uploading;
  final bool isEdit;
  final VoidCallback onCancel;
  final VoidCallback onSubmit;

  @override
  Widget build(BuildContext context) {
    final busy = saving || uploading;
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 12, 20, 14),
      decoration: const BoxDecoration(
        color: AppColors.surfaceAlt,
        border: Border(top: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              uploading
                  ? '等待商品图片上传…'
                  : saving
                  ? '正在保存商品档案…'
                  : '商品档案会同步到 ERP 数据库',
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ),
          OutlinedButton(
            onPressed: busy ? null : onCancel,
            child: const Text('取消'),
          ),
          const SizedBox(width: 10),
          FilledButton.icon(
            onPressed: busy ? null : onSubmit,
            icon: saving
                ? const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Icon(Icons.check_rounded, size: 17),
            label: Text(uploading ? '上传图片中…' : (isEdit ? '保存修改' : '创建商品')),
          ),
        ],
      ),
    );
  }
}

class _FieldLabel extends StatelessWidget {
  const _FieldLabel(this.text, {this.isRequired = false});

  final String text;
  final bool isRequired;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        children: [
          Text(
            text,
            style: const TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w600,
              color: AppColors.ink2,
            ),
          ),
          if (isRequired)
            const Text(
              ' *',
              style: TextStyle(fontSize: 11, color: AppColors.danger),
            ),
        ],
      ),
    );
  }
}

class _ErrorStrip extends StatelessWidget {
  const _ErrorStrip({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: AppColors.dangerSoft,
        borderRadius: BorderRadius.circular(7),
        border: Border.all(color: const Color(0xFFF6CACA)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(
            Icons.error_outline_rounded,
            size: 17,
            color: AppColors.danger,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(
                fontSize: 12,
                color: AppColors.danger,
                height: 1.4,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
