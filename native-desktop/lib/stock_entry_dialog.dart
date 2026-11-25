import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'format.dart';
import 'models.dart';
import 'theme.dart';

/// 手工登记一条入库 / 出库流水。
///
/// [product] 为空时在弹窗内搜索选择商品；从商品抽屉进入时固定商品。
Future<bool?> showStockEntryDialog(
  BuildContext context, {
  required AppController controller,
  required String type,
  Product? product,
}) {
  return showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (_) =>
        _StockEntryDialog(controller: controller, type: type, product: product),
  );
}

class _StockEntryDialog extends StatefulWidget {
  const _StockEntryDialog({
    required this.controller,
    required this.type,
    this.product,
  });

  final AppController controller;
  final String type;
  final Product? product;

  @override
  State<_StockEntryDialog> createState() => _StockEntryDialogState();
}

class _StockEntryDialogState extends State<_StockEntryDialog> {
  final TextEditingController _search = TextEditingController();
  final TextEditingController _quantity = TextEditingController(text: '1');
  final TextEditingController _cost = TextEditingController();
  final TextEditingController _note = TextEditingController();

  Product? _product;
  String? _error;
  bool _submitting = false;

  bool get _inbound => widget.type == 'in';
  bool get _productLocked => widget.product != null;

  @override
  void initState() {
    super.initState();
    _product = widget.product;
    if (_product != null) {
      _cost.text = _product!.costPrice.toStringAsFixed(2);
    }
    _search.addListener(_onSearchChanged);
    _quantity.addListener(_onQuantityChanged);
  }

  @override
  void dispose() {
    _search.removeListener(_onSearchChanged);
    _quantity.removeListener(_onQuantityChanged);
    _search.dispose();
    _quantity.dispose();
    _cost.dispose();
    _note.dispose();
    super.dispose();
  }

  void _onSearchChanged() => setState(() {});
  void _onQuantityChanged() => setState(() {});

  List<Product> get _matches {
    final query = _search.text.trim().toLowerCase();
    final all = widget.controller.products;
    if (query.isEmpty) return all.take(8).toList();
    return all
        .where(
          (product) =>
              product.name.toLowerCase().contains(query) ||
              product.barcode.toLowerCase().contains(query) ||
              product.category.toLowerCase().contains(query),
        )
        .take(8)
        .toList();
  }

  double get _qty => double.tryParse(_quantity.text.trim()) ?? 0;
  double get _unitCost => double.tryParse(_cost.text.trim()) ?? 0;

  double? get _afterStock {
    final product = _product;
    if (product == null) return null;
    return _inbound ? product.stock + _qty : product.stock - _qty;
  }

  String? get _quantityHint {
    final product = _product;
    if (product == null) return null;
    if (_qty <= 0) return '请输入大于 0 的数量';
    if (!_inbound && _qty > product.available) {
      return '可用库存不足，当前可用 ${formatQty(product.available)}';
    }
    return null;
  }

  void _selectProduct(Product product) {
    setState(() {
      _product = product;
      _cost.text = product.costPrice.toStringAsFixed(2);
      _error = null;
    });
  }

  Future<void> _submit() async {
    final product = _product;
    if (product == null) {
      setState(() => _error = '请先选择商品');
      return;
    }
    if (_qty <= 0) {
      setState(() => _error = '数量必须大于 0');
      return;
    }
    if (!_inbound && _qty > product.available) {
      setState(() => _error = '可用库存不足，当前可用 ${formatQty(product.available)}');
      return;
    }
    if (_inbound && _unitCost < 0) {
      setState(() => _error = '单位成本不能为负数');
      return;
    }

    setState(() {
      _submitting = true;
      _error = null;
    });
    final error = await widget.controller.createStockMovement(
      product: product,
      type: widget.type,
      quantity: _qty,
      unitCost: _inbound ? _unitCost : product.costPrice,
      note: _note.text,
    );
    if (!mounted) return;
    if (error == null) {
      Navigator.of(context).pop(true);
      return;
    }
    setState(() {
      _submitting = false;
      _error = error;
    });
  }

  @override
  Widget build(BuildContext context) {
    final accent = _inbound ? AppColors.success : AppColors.danger;
    final soft = _inbound ? AppColors.successSoft : AppColors.dangerSoft;
    return Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.symmetric(horizontal: 32, vertical: 28),
      child: Container(
        width: 560,
        constraints: const BoxConstraints(maxHeight: 690),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(14),
          boxShadow: const [
            BoxShadow(
              color: Color(0x2E0B1B33),
              blurRadius: 36,
              offset: Offset(0, 16),
            ),
          ],
        ),
        clipBehavior: Clip.antiAlias,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Container(
              padding: const EdgeInsets.fromLTRB(24, 20, 18, 18),
              decoration: const BoxDecoration(
                color: AppColors.surface,
                border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
              ),
              child: Row(
                children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: soft,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Icon(
                      _inbound
                          ? Icons.south_west_rounded
                          : Icons.north_east_rounded,
                      size: 24,
                      color: accent,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _inbound ? '登记入库' : '登记出库',
                          style: const TextStyle(
                            fontSize: 19,
                            fontWeight: FontWeight.w700,
                            color: AppColors.ink,
                          ),
                        ),
                        const SizedBox(height: 3),
                        const Text(
                          'MANUAL STOCK MOVEMENT',
                          style: TextStyle(
                            fontSize: 10.5,
                            color: AppColors.faint,
                            letterSpacing: 1,
                          ),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    tooltip: '关闭',
                    onPressed: _submitting
                        ? null
                        : () => Navigator.of(context).pop(false),
                    icon: const Icon(
                      Icons.close_rounded,
                      size: 20,
                      color: AppColors.muted,
                    ),
                  ),
                ],
              ),
            ),
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(24, 22, 24, 22),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_product == null)
                      _buildProductPicker()
                    else
                      _buildSelectedProduct(),
                    const SizedBox(height: 20),
                    const _FieldLabel('数量'),
                    const SizedBox(height: 7),
                    TextField(
                      controller: _quantity,
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      style: AppText.number.copyWith(fontSize: 14),
                      decoration: const InputDecoration(
                        hintText: '请输入数量',
                        suffixText: '件',
                      ),
                      onSubmitted: (_) => _submit(),
                    ),
                    if (_quantityHint != null) ...[
                      const SizedBox(height: 6),
                      Text(
                        _quantityHint!,
                        style: const TextStyle(
                          fontSize: 11,
                          color: AppColors.danger,
                        ),
                      ),
                    ],
                    if (_product != null && _afterStock != null) ...[
                      const SizedBox(height: 8),
                      _buildStockPreview(),
                    ],
                    const SizedBox(height: 18),
                    const _FieldLabel('单位成本'),
                    const SizedBox(height: 7),
                    TextField(
                      controller: _cost,
                      enabled: _inbound,
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      style: AppText.number.copyWith(fontSize: 14),
                      decoration: InputDecoration(
                        prefixText: '¥ ',
                        hintText: '0.00',
                        helperText: _inbound ? '入库时可按本次进价更新流水成本' : null,
                      ),
                    ),
                    const SizedBox(height: 16),
                    const _FieldLabel('备注（选填）'),
                    const SizedBox(height: 7),
                    TextField(
                      controller: _note,
                      maxLines: 3,
                      minLines: 2,
                      style: const TextStyle(fontSize: 12.5),
                      decoration: const InputDecoration(
                        hintText: '例如：供应商到货、盘点差异、样品领用',
                      ),
                    ),
                    if (_error != null) ...[
                      const SizedBox(height: 16),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 10,
                        ),
                        decoration: BoxDecoration(
                          color: AppColors.dangerSoft,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: const Color(0xFFF4C7C7)),
                        ),
                        child: Row(
                          children: [
                            const Icon(
                              Icons.error_outline_rounded,
                              size: 16,
                              color: AppColors.danger,
                            ),
                            const SizedBox(width: 7),
                            Expanded(
                              child: Text(
                                _error!,
                                style: const TextStyle(
                                  fontSize: 11.5,
                                  color: AppColors.danger,
                                  height: 1.4,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
            Container(
              padding: const EdgeInsets.fromLTRB(24, 13, 24, 15),
              decoration: const BoxDecoration(
                color: AppColors.surfaceAlt,
                border: Border(top: BorderSide(color: AppColors.borderSoft)),
              ),
              child: Row(
                children: [
                  const Expanded(
                    child: Text(
                      '登记后将同步更新商品库存并生成流水',
                      style: TextStyle(fontSize: 10.5, color: AppColors.faint),
                    ),
                  ),
                  const SizedBox(width: 12),
                  OutlinedButton(
                    onPressed: _submitting
                        ? null
                        : () => Navigator.of(context).pop(false),
                    child: const Text('取消'),
                  ),
                  const SizedBox(width: 8),
                  FilledButton.icon(
                    onPressed: _submitting ? null : _submit,
                    icon: _submitting
                        ? const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : Icon(
                            _inbound
                                ? Icons.add_box_outlined
                                : Icons.indeterminate_check_box_outlined,
                            size: 17,
                          ),
                    label: Text(_inbound ? '确认入库' : '确认出库'),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildProductPicker() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const _FieldLabel('选择商品'),
        const SizedBox(height: 7),
        TextField(
          controller: _search,
          autofocus: true,
          style: const TextStyle(fontSize: 12.5),
          decoration: const InputDecoration(
            hintText: '搜索商品名、条码或分类',
            prefixIcon: Icon(
              Icons.search_rounded,
              size: 18,
              color: AppColors.faint,
            ),
          ),
        ),
        const SizedBox(height: 8),
        Container(
          constraints: const BoxConstraints(maxHeight: 144),
          decoration: BoxDecoration(
            color: AppColors.surfaceAlt,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: AppColors.border),
          ),
          clipBehavior: Clip.antiAlias,
          child: _matches.isEmpty
              ? const Padding(
                  padding: EdgeInsets.all(16),
                  child: Text(
                    '没有匹配的商品',
                    style: TextStyle(fontSize: 11.5, color: AppColors.muted),
                  ),
                )
              : ListView.separated(
                  shrinkWrap: true,
                  itemCount: _matches.length,
                  separatorBuilder: (_, _) =>
                      const Divider(height: 1, color: AppColors.borderSoft),
                  itemBuilder: (context, index) {
                    final product = _matches[index];
                    return InkWell(
                      onTap: () => _selectProduct(product),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 9,
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    product.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w600,
                                      color: AppColors.ink,
                                    ),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    product.barcode.isEmpty
                                        ? '无条码'
                                        : product.barcode,
                                    style: AppText.mono.copyWith(
                                      fontSize: 10,
                                      color: AppColors.faint,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 12),
                            Text(
                              '库存 ${formatQty(product.stock)}',
                              style: const TextStyle(
                                fontSize: 10.5,
                                color: AppColors.muted,
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  Widget _buildSelectedProduct() {
    final product = _product!;
    return Container(
      padding: const EdgeInsets.fromLTRB(13, 12, 10, 12),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(9),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Row(
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: AppColors.brandSoft,
              borderRadius: BorderRadius.circular(8),
            ),
            child: const Icon(
              Icons.inventory_2_outlined,
              size: 19,
              color: AppColors.brand,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  product.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  '${product.barcode.isEmpty ? '无条码' : product.barcode} · 可用 ${formatQty(product.available)}',
                  style: const TextStyle(
                    fontSize: 10.5,
                    color: AppColors.muted,
                  ),
                ),
              ],
            ),
          ),
          if (!_productLocked)
            TextButton(
              onPressed: () => setState(() => _product = null),
              child: const Text('重选'),
            ),
        ],
      ),
    );
  }

  Widget _buildStockPreview() {
    final product = _product!;
    final after = _afterStock!;
    final negative = after < 0;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
      decoration: BoxDecoration(
        color: negative ? AppColors.dangerSoft : AppColors.brandSoft,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        children: [
          Icon(
            _inbound ? Icons.trending_up_rounded : Icons.trending_down_rounded,
            size: 16,
            color: negative ? AppColors.danger : AppColors.brand,
          ),
          const SizedBox(width: 7),
          Text(
            '当前 ${formatQty(product.stock)}',
            style: const TextStyle(fontSize: 11, color: AppColors.muted),
          ),
          const SizedBox(width: 8),
          const Icon(
            Icons.arrow_forward_rounded,
            size: 13,
            color: AppColors.faint,
          ),
          const SizedBox(width: 8),
          Text(
            '登记后 ${formatQty(after)}',
            style: TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w700,
              color: negative ? AppColors.danger : AppColors.ink2,
            ),
          ),
        ],
      ),
    );
  }
}

class _FieldLabel extends StatelessWidget {
  const _FieldLabel(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Text(
      text,
      style: const TextStyle(
        fontSize: 10.5,
        fontWeight: FontWeight.w700,
        color: AppColors.faint,
        letterSpacing: 1,
      ),
    );
  }
}
