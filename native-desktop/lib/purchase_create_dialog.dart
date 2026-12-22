import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'format.dart';
import 'models.dart';
import 'theme.dart';

Future<MutationResult?> showPurchaseCreateDialog(
  BuildContext context, {
  required AppController controller,
}) {
  return showDialog<MutationResult>(
    context: context,
    barrierDismissible: false,
    barrierColor: const Color(0x800B1B33),
    builder: (context) => _PurchaseCreateDialog(controller: controller),
  );
}

class _LineDraft {
  _LineDraft({required this.key, this.product}) {
    final price = product?.costPrice ?? 0;
    cost = TextEditingController(
      text: price > 0 ? price.toStringAsFixed(2) : '',
    );
  }

  final int key;
  Product? product;
  final TextEditingController quantity = TextEditingController(text: '1');
  late final TextEditingController cost;

  double get quantityValue => double.tryParse(quantity.text.trim()) ?? 0;
  double get costValue => double.tryParse(cost.text.trim()) ?? 0;
  double get amount => quantityValue * costValue;

  void dispose() {
    quantity.dispose();
    cost.dispose();
  }
}

class _PurchaseCreateDialog extends StatefulWidget {
  const _PurchaseCreateDialog({required this.controller});

  final AppController controller;

  @override
  State<_PurchaseCreateDialog> createState() => _PurchaseCreateDialogState();
}

class _PurchaseCreateDialogState extends State<_PurchaseCreateDialog> {
  final TextEditingController _scan = TextEditingController();
  final TextEditingController _note = TextEditingController();
  final FocusNode _scanFocus = FocusNode();
  final List<_LineDraft> _lines = [];
  String _supplierId = '';
  String _error = '';
  bool _saving = false;
  int _nextKey = 1;

  @override
  void initState() {
    super.initState();
    _addLine();
  }

  @override
  void dispose() {
    _scan.dispose();
    _note.dispose();
    _scanFocus.dispose();
    for (final line in _lines) {
      line.dispose();
    }
    super.dispose();
  }

  _LineDraft _addLine({Product? product}) {
    final line = _LineDraft(key: _nextKey++, product: product);
    line.quantity.addListener(_onChanged);
    line.cost.addListener(_onChanged);
    _lines.add(line);
    return line;
  }

  void _onChanged() {
    if (mounted) setState(() {});
  }

  void _removeLine(_LineDraft line) {
    if (_lines.length == 1) {
      final old = _lines.first;
      setState(() {
        _lines
          ..clear()
          ..add(_addLine());
      });
      old.dispose();
      return;
    }
    setState(() => _lines.remove(line));
    line.dispose();
  }

  double get _total => _lines.fold(0, (sum, line) => sum + line.amount);
  int get _filledCount => _lines.where((line) => line.product != null).length;
  double get _totalQty => _lines
      .where((line) => line.product != null)
      .fold(0, (sum, line) => sum + line.quantityValue);

  Future<void> _pickProduct(_LineDraft line) async {
    final product = await showDialog<Product>(
      context: context,
      barrierColor: const Color(0x800B1B33),
      builder: (context) =>
          _ProductPickerDialog(products: widget.controller.products),
    );
    if (product == null || !mounted) return;
    setState(() {
      line.product = product;
      final price = product.costPrice;
      line.cost.text = price > 0 ? price.toStringAsFixed(2) : '';
      _error = '';
    });
  }

  Supplier? get _selectedSupplier {
    for (final supplier in widget.controller.suppliers) {
      if (supplier.id == _supplierId) return supplier;
    }
    return null;
  }

  Future<void> _pickSupplier() async {
    final supplier = await showDialog<Supplier>(
      context: context,
      barrierColor: const Color(0x800B1B33),
      builder: (context) =>
          _SupplierPickerDialog(suppliers: widget.controller.suppliers),
    );
    if (supplier == null || !mounted) return;
    setState(() {
      _supplierId = supplier.id;
      _error = '';
    });
  }

  void _addByScan() {
    final code = _scan.text.trim();
    if (code.isEmpty) return;
    Product? found;
    for (final product in widget.controller.products) {
      if (product.barcode == code ||
          product.name.toLowerCase() == code.toLowerCase()) {
        found = product;
        break;
      }
    }
    if (found == null) {
      setState(() => _error = '没有找到条码或名称「$code」对应的商品');
      _scan.selection = TextSelection(
        baseOffset: 0,
        extentOffset: _scan.text.length,
      );
      _scanFocus.requestFocus();
      return;
    }
    final existingMatches = _lines.where(
      (line) => line.product?.id == found!.id,
    );
    final existing = existingMatches.isEmpty ? null : existingMatches.first;
    if (existing != null) {
      final qty = existing.quantityValue;
      existing.quantity.text = '${qty <= 0 ? 1 : qty + 1}';
    } else {
      final blankMatches = _lines.where((line) => line.product == null);
      final blank = blankMatches.isEmpty ? null : blankMatches.first;
      if (blank != null) {
        setState(() {
          blank.product = found;
          final price = found!.costPrice;
          blank.cost.text = price > 0 ? price.toStringAsFixed(2) : '';
        });
      } else {
        setState(() => _addLine(product: found));
      }
    }
    setState(() {
      _scan.clear();
      _error = '';
    });
    _scanFocus.requestFocus();
  }

  String? _validate() {
    if (_supplierId.isEmpty) return '请选择供应商';
    final active = _lines.where((line) => line.product != null).toList();
    if (active.isEmpty) return '请至少添加一条采购明细';
    final seen = <String>{};
    for (var i = 0; i < active.length; i++) {
      final line = active[i];
      if (!seen.add(line.product!.id)) {
        return '「${line.product!.name}」重复出现，请合并为一行';
      }
      if (line.quantityValue <= 0) return '第 ${i + 1} 行数量必须大于 0';
      if (line.costValue < 0) return '第 ${i + 1} 行进价不能为负数';
    }
    return null;
  }

  Future<void> _submit() async {
    if (_saving) return;
    final error = _validate();
    if (error != null) {
      setState(() => _error = error);
      return;
    }
    setState(() {
      _saving = true;
      _error = '';
    });
    final items = _lines
        .where((line) => line.product != null)
        .map(
          (line) => <String, dynamic>{
            'product': line.product!.id,
            'quantity': line.quantityValue,
            'costPrice': line.costValue,
          },
        )
        .toList();
    final result = await widget.controller.createPurchase(
      supplierId: _supplierId,
      items: items,
      note: _note.text,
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

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: AppColors.surface,
      insetPadding: const EdgeInsets.symmetric(horizontal: 40, vertical: 28),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      clipBehavior: Clip.antiAlias,
      child: SizedBox(
        width: 920,
        height: 680,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _header(),
            const Divider(height: 1),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(24, 18, 24, 18),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(child: _leftPanel()),
                    const SizedBox(width: 18),
                    SizedBox(width: 250, child: _summaryPanel()),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _header() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 18, 16, 16),
      child: Row(
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: AppColors.brandSoft,
              borderRadius: BorderRadius.circular(9),
            ),
            child: const Icon(
              Icons.local_shipping_outlined,
              size: 19,
              color: AppColors.brand,
            ),
          ),
          const SizedBox(width: 11),
          const Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '新增采购单',
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                SizedBox(height: 2),
                Text(
                  'PURCHASE ORDER / 创建后进入待审核，收货后入库',
                  style: TextStyle(fontSize: 10, color: AppColors.faint),
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: '关闭',
            onPressed: _saving ? null : () => Navigator.of(context).pop(),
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

  Widget _leftPanel() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const SizedBox(
              width: 64,
              child: Text(
                '供应商 *',
                style: TextStyle(fontSize: 11.5, color: AppColors.muted),
              ),
            ),
            SizedBox(
              width: 260,
              height: 40,
              child: OutlinedButton(
                onPressed: _pickSupplier,
                style: OutlinedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 11),
                  backgroundColor: AppColors.surfaceAlt,
                  side: const BorderSide(color: AppColors.border),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        _selectedSupplier?.name ?? '选择供应商',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        textAlign: TextAlign.left,
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w400,
                          color: _selectedSupplier == null
                              ? AppColors.faint
                              : AppColors.ink2,
                        ),
                      ),
                    ),
                    const Icon(
                      Icons.expand_more_rounded,
                      size: 19,
                      color: AppColors.muted,
                    ),
                  ],
                ),
              ),
            ),
            const Spacer(),
            const Text(
              '审核通过后收货才入库',
              style: TextStyle(fontSize: 10, color: AppColors.faint),
            ),
          ],
        ),
        const SizedBox(height: 10),
        SizedBox(
          height: 38,
          child: TextField(
            controller: _scan,
            focusNode: _scanFocus,
            style: const TextStyle(fontSize: 12),
            onSubmitted: (_) => _addByScan(),
            decoration: InputDecoration(
              hintText: '扫码枪扫描条码或输入商品名后回车，自动加入明细',
              prefixIcon: const Icon(
                Icons.qr_code_scanner_rounded,
                size: 17,
                color: AppColors.brand,
              ),
              suffixIcon: IconButton(
                tooltip: '加入明细',
                onPressed: _addByScan,
                icon: const Icon(Icons.add_circle_outline_rounded, size: 17),
              ),
              contentPadding: const EdgeInsets.symmetric(vertical: 8),
            ),
          ),
        ),
        const SizedBox(height: 10),
        Expanded(
          child: Container(
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(9),
              border: Border.all(color: AppColors.border),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                Container(
                  height: 40,
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  color: AppColors.surfaceAlt,
                  child: Row(
                    children: const [
                      Expanded(
                        child: Text(
                          '商品',
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: AppColors.muted,
                          ),
                        ),
                      ),
                      SizedBox(
                        width: 78,
                        child: Text(
                          '数量',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: AppColors.muted,
                          ),
                        ),
                      ),
                      SizedBox(
                        width: 100,
                        child: Text(
                          '进价',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: AppColors.muted,
                          ),
                        ),
                      ),
                      SizedBox(
                        width: 96,
                        child: Text(
                          '小计',
                          textAlign: TextAlign.right,
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: AppColors.muted,
                          ),
                        ),
                      ),
                      SizedBox(width: 34),
                    ],
                  ),
                ),
                const Divider(height: 1),
                Expanded(
                  child: ListView.separated(
                    itemCount: _lines.length,
                    separatorBuilder: (_, _) => const Divider(height: 1),
                    itemBuilder: (context, index) =>
                        _lineRow(_lines[index], index),
                  ),
                ),
                const Divider(height: 1),
                Container(
                  height: 38,
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  child: Row(
                    children: [
                      TextButton.icon(
                        onPressed: () => setState(() => _addLine()),
                        style: TextButton.styleFrom(
                          padding: const EdgeInsets.symmetric(horizontal: 6),
                        ),
                        icon: const Icon(Icons.add_rounded, size: 16),
                        label: const Text(
                          '添加明细',
                          style: TextStyle(fontSize: 11.5),
                        ),
                      ),
                      const Spacer(),
                      Text(
                        '进价默认取商品成本价，可逐行调整',
                        style: const TextStyle(
                          fontSize: 10,
                          color: AppColors.faint,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _lineRow(_LineDraft line, int index) {
    return Container(
      height: 54,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      child: Row(
        children: [
          Expanded(
            child: InkWell(
              onTap: () => _pickProduct(line),
              borderRadius: BorderRadius.circular(6),
              child: Container(
                height: 36,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                decoration: BoxDecoration(
                  color: AppColors.surfaceAlt,
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(color: AppColors.border),
                ),
                child: Row(
                  children: [
                    Icon(
                      line.product == null
                          ? Icons.search_rounded
                          : Icons.inventory_2_outlined,
                      size: 15,
                      color: line.product == null
                          ? AppColors.faint
                          : AppColors.brand,
                    ),
                    const SizedBox(width: 7),
                    Expanded(
                      child: Text(
                        line.product == null ? '选择商品' : line.product!.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11.5,
                          color: line.product == null
                              ? AppColors.faint
                              : AppColors.ink2,
                        ),
                      ),
                    ),
                    if (line.product?.barcode.isNotEmpty == true)
                      Text(
                        line.product!.barcode,
                        style: AppText.mono.copyWith(
                          fontSize: 9.5,
                          color: AppColors.faint,
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          SizedBox(
            width: 78,
            height: 34,
            child: TextField(
              controller: line.quantity,
              textAlign: TextAlign.center,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              style: AppText.number.copyWith(fontSize: 11.5),
              decoration: const InputDecoration(
                contentPadding: EdgeInsets.symmetric(horizontal: 6),
              ),
            ),
          ),
          const SizedBox(width: 8),
          SizedBox(
            width: 100,
            height: 34,
            child: TextField(
              controller: line.cost,
              textAlign: TextAlign.right,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              style: AppText.number.copyWith(fontSize: 11.5),
              decoration: const InputDecoration(
                prefixText: '¥ ',
                prefixStyle: TextStyle(fontSize: 10.5, color: AppColors.faint),
                contentPadding: EdgeInsets.symmetric(horizontal: 8),
              ),
            ),
          ),
          const SizedBox(width: 8),
          SizedBox(
            width: 96,
            child: Text(
              formatMoney(line.amount),
              textAlign: TextAlign.right,
              style: AppText.number.copyWith(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          SizedBox(
            width: 34,
            child: IconButton(
              tooltip: '删除明细',
              onPressed: () => _removeLine(line),
              icon: const Icon(
                Icons.close_rounded,
                size: 15,
                color: AppColors.faint,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _summaryPanel() {
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(9),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            '采购汇总',
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: AppColors.ink,
            ),
          ),
          const SizedBox(height: 14),
          _kv('明细行数', '$_filledCount 行'),
          _kv('总数量', formatQty(_totalQty)),
          const Divider(height: 20),
          const Text(
            '采购合计',
            style: TextStyle(fontSize: 10.5, color: AppColors.muted),
          ),
          const SizedBox(height: 4),
          Text(
            formatMoney(_total),
            style: const TextStyle(
              fontSize: 22,
              height: 1.1,
              fontWeight: FontWeight.w700,
              color: AppColors.ink,
            ),
          ),
          const SizedBox(height: 16),
          const Text(
            '备注',
            style: TextStyle(fontSize: 10.5, color: AppColors.muted),
          ),
          const SizedBox(height: 5),
          SizedBox(
            height: 82,
            child: TextField(
              controller: _note,
              maxLines: 3,
              style: const TextStyle(fontSize: 11.5, height: 1.45),
              decoration: const InputDecoration(
                hintText: '交期、运输方式、约定条款',
                contentPadding: EdgeInsets.all(9),
              ),
            ),
          ),
          const Spacer(),
          if (_error.isNotEmpty) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 8),
              decoration: BoxDecoration(
                color: AppColors.dangerSoft,
                borderRadius: BorderRadius.circular(6),
              ),
              child: Text(
                _error,
                style: const TextStyle(
                  fontSize: 10.5,
                  color: AppColors.danger,
                  height: 1.4,
                ),
              ),
            ),
            const SizedBox(height: 10),
          ],
          FilledButton.icon(
            onPressed: _saving ? null : _submit,
            style: FilledButton.styleFrom(
              minimumSize: const Size(0, 42),
              padding: const EdgeInsets.symmetric(horizontal: 12),
            ),
            icon: _saving
                ? const SizedBox(
                    width: 15,
                    height: 15,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Icon(Icons.check_rounded, size: 17),
            label: Text(_saving ? '提交中…' : '创建采购单'),
          ),
          const SizedBox(height: 8),
          const Text(
            '创建后进入待审核；审核通过后确认收货，才会入库并生成应付。',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 9.5,
              height: 1.45,
              color: AppColors.faint,
            ),
          ),
        ],
      ),
    );
  }

  Widget _kv(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        children: [
          Text(
            label,
            style: const TextStyle(fontSize: 11, color: AppColors.muted),
          ),
          const Spacer(),
          Text(
            value,
            style: const TextStyle(
              fontSize: 11.5,
              color: AppColors.ink2,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _SupplierPickerDialog extends StatefulWidget {
  const _SupplierPickerDialog({required this.suppliers});

  final List<Supplier> suppliers;

  @override
  State<_SupplierPickerDialog> createState() => _SupplierPickerDialogState();
}

class _SupplierPickerDialogState extends State<_SupplierPickerDialog> {
  final TextEditingController _search = TextEditingController();
  String _query = '';

  List<Supplier> get _rows {
    final lower = _query.toLowerCase();
    if (lower.isEmpty) return widget.suppliers;
    return widget.suppliers.where((supplier) {
      return supplier.name.toLowerCase().contains(lower) ||
          supplier.code.toLowerCase().contains(lower) ||
          supplier.phone.toLowerCase().contains(lower);
    }).toList();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    return Dialog(
      backgroundColor: AppColors.surface,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: SizedBox(
        width: 500,
        height: 480,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 18, 12, 10),
              child: Row(
                children: [
                  const Expanded(
                    child: Text(
                      '选择供应商',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        color: AppColors.ink,
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: '关闭',
                    onPressed: () => Navigator.of(context).pop(),
                    icon: const Icon(
                      Icons.close_rounded,
                      size: 19,
                      color: AppColors.muted,
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: SizedBox(
                height: 38,
                child: TextField(
                  controller: _search,
                  autofocus: true,
                  style: const TextStyle(fontSize: 12.5),
                  onChanged: (value) => setState(() => _query = value.trim()),
                  decoration: const InputDecoration(
                    hintText: '搜索供应商名称、编号或电话',
                    prefixIcon: Icon(
                      Icons.search_rounded,
                      size: 17,
                      color: AppColors.faint,
                    ),
                    contentPadding: EdgeInsets.symmetric(vertical: 8),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 10),
            const Divider(height: 1),
            Expanded(
              child: rows.isEmpty
                  ? const Center(
                      child: Text(
                        '没有匹配的供应商',
                        style: TextStyle(fontSize: 12, color: AppColors.muted),
                      ),
                    )
                  : ListView.builder(
                      itemExtent: 56,
                      itemCount: rows.length,
                      itemBuilder: (context, index) {
                        final supplier = rows[index];
                        return InkWell(
                          onTap: () => Navigator.of(context).pop(supplier),
                          hoverColor: const Color(0xFFF4F8FF),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 20),
                            decoration: const BoxDecoration(
                              border: Border(
                                bottom: BorderSide(color: AppColors.borderSoft),
                              ),
                            ),
                            child: Row(
                              children: [
                                Container(
                                  width: 30,
                                  height: 30,
                                  decoration: BoxDecoration(
                                    color: AppColors.brandSoft,
                                    borderRadius: BorderRadius.circular(6),
                                  ),
                                  alignment: Alignment.center,
                                  child: Text(
                                    supplier.name.isEmpty
                                        ? '?'
                                        : supplier.name.substring(0, 1),
                                    style: const TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.brand,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Column(
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        supplier.name,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 12.5,
                                          color: AppColors.ink,
                                        ),
                                      ),
                                      Text(
                                        [
                                          if (supplier.code.isNotEmpty)
                                            supplier.code,
                                          if (supplier.contact.isNotEmpty)
                                            supplier.contact,
                                          if (supplier.phone.isNotEmpty)
                                            supplier.phone,
                                        ].join(' · '),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 9.5,
                                          color: AppColors.faint,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
              decoration: const BoxDecoration(
                color: AppColors.surfaceAlt,
                border: Border(top: BorderSide(color: AppColors.borderSoft)),
              ),
              child: Text(
                '共 ${rows.length} 个供应商',
                style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ProductPickerDialog extends StatefulWidget {
  const _ProductPickerDialog({required this.products});

  final List<Product> products;

  @override
  State<_ProductPickerDialog> createState() => _ProductPickerDialogState();
}

class _ProductPickerDialogState extends State<_ProductPickerDialog> {
  final TextEditingController _search = TextEditingController();
  String _query = '';

  List<Product> get _rows {
    final lower = _query.toLowerCase();
    if (lower.isEmpty) return widget.products;
    return widget.products.where((product) {
      return product.name.toLowerCase().contains(lower) ||
          product.barcode.toLowerCase().contains(lower) ||
          product.category.toLowerCase().contains(lower);
    }).toList();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    return Dialog(
      backgroundColor: AppColors.surface,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: SizedBox(
        width: 560,
        height: 600,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 18, 12, 10),
              child: Row(
                children: [
                  const Expanded(
                    child: Text(
                      '选择商品',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        color: AppColors.ink,
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: '关闭',
                    onPressed: () => Navigator.of(context).pop(),
                    icon: const Icon(
                      Icons.close_rounded,
                      size: 19,
                      color: AppColors.muted,
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: SizedBox(
                height: 38,
                child: TextField(
                  controller: _search,
                  autofocus: true,
                  style: const TextStyle(fontSize: 12.5),
                  onChanged: (value) => setState(() => _query = value.trim()),
                  decoration: const InputDecoration(
                    hintText: '搜索商品名、条码或分类',
                    prefixIcon: Icon(
                      Icons.search_rounded,
                      size: 17,
                      color: AppColors.faint,
                    ),
                    contentPadding: EdgeInsets.symmetric(vertical: 8),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 10),
            const Divider(height: 1),
            Container(
              height: 36,
              padding: const EdgeInsets.symmetric(horizontal: 20),
              color: AppColors.surfaceAlt,
              child: const Row(
                children: [
                  Expanded(child: Text('商品', style: _pickerHeader)),
                  SizedBox(
                    width: 84,
                    child: Text(
                      '库存',
                      textAlign: TextAlign.right,
                      style: _pickerHeader,
                    ),
                  ),
                  SizedBox(
                    width: 100,
                    child: Text(
                      '成本价',
                      textAlign: TextAlign.right,
                      style: _pickerHeader,
                    ),
                  ),
                ],
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: rows.isEmpty
                  ? const Center(
                      child: Text(
                        '没有匹配的商品',
                        style: TextStyle(fontSize: 12, color: AppColors.muted),
                      ),
                    )
                  : ListView.builder(
                      itemExtent: 50,
                      itemCount: rows.length,
                      itemBuilder: (context, index) {
                        final product = rows[index];
                        return InkWell(
                          onTap: () => Navigator.of(context).pop(product),
                          hoverColor: const Color(0xFFF4F8FF),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 20),
                            decoration: const BoxDecoration(
                              border: Border(
                                bottom: BorderSide(color: AppColors.borderSoft),
                              ),
                            ),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        product.name,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 12,
                                          color: AppColors.ink,
                                        ),
                                      ),
                                      if (product.barcode.isNotEmpty)
                                        Text(
                                          product.barcode,
                                          style: AppText.mono.copyWith(
                                            fontSize: 9.5,
                                            color: AppColors.faint,
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                                SizedBox(
                                  width: 84,
                                  child: Text(
                                    formatQty(product.stock),
                                    textAlign: TextAlign.right,
                                    style: AppText.number.copyWith(
                                      fontSize: 11.5,
                                    ),
                                  ),
                                ),
                                SizedBox(
                                  width: 100,
                                  child: Text(
                                    formatMoney(product.costPrice),
                                    textAlign: TextAlign.right,
                                    style: AppText.number.copyWith(
                                      fontSize: 11.5,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
              decoration: const BoxDecoration(
                color: AppColors.surfaceAlt,
                border: Border(top: BorderSide(color: AppColors.borderSoft)),
              ),
              child: Text(
                '共 ${rows.length} 个商品，点击行选中',
                style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

const _pickerHeader = TextStyle(
  fontSize: 10.5,
  fontWeight: FontWeight.w600,
  color: AppColors.muted,
);
