import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'models.dart';
import 'theme.dart';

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

  Future<void> _submit() async {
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
              onClose: _saving ? null : () => Navigator.of(context).pop(),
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
                    const SizedBox(height: 14),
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
    required this.isEdit,
    required this.onCancel,
    required this.onSubmit,
  });

  final bool saving;
  final bool isEdit;
  final VoidCallback onCancel;
  final VoidCallback onSubmit;

  @override
  Widget build(BuildContext context) {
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
              saving ? '正在保存商品档案…' : '商品档案会同步到 ERP 数据库',
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ),
          OutlinedButton(
            onPressed: saving ? null : onCancel,
            child: const Text('取消'),
          ),
          const SizedBox(width: 10),
          FilledButton.icon(
            onPressed: saving ? null : onSubmit,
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
            label: Text(isEdit ? '保存修改' : '创建商品'),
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
