import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'format.dart';
import 'models.dart';
import 'theme.dart';

Future<MutationResult?> showSaleCreateDialog(
  BuildContext context, {
  required AppController controller,
  String? initialClientId,
  String? initialNote,
  List<({String productId, double quantity, double price})>? initialLines,
}) {
  return showDialog<MutationResult>(
    context: context,
    barrierDismissible: false,
    barrierColor: const Color(0x800B1B33),
    builder: (context) => _SaleCreateDialog(
      controller: controller,
      initialClientId: initialClientId,
      initialNote: initialNote,
      initialLines: initialLines,
    ),
  );
}

class _LineDraft {
  _LineDraft({required this.key, this.product}) {
    final price = product?.retailPrice ?? 0;
    this.price = TextEditingController(
      text: price > 0 ? price.toStringAsFixed(2) : '',
    );
  }

  final int key;
  Product? product;
  final TextEditingController quantity = TextEditingController(text: '1');
  late final TextEditingController price;

  double get quantityValue => double.tryParse(quantity.text.trim()) ?? 0;
  double get priceValue => double.tryParse(price.text.trim()) ?? 0;
  double get amount => quantityValue * priceValue;
  double get profit => quantityValue * (priceValue - (product?.costPrice ?? 0));

  void dispose() {
    quantity.dispose();
    price.dispose();
  }
}

class _SaleCreateDialog extends StatefulWidget {
  const _SaleCreateDialog({
    required this.controller,
    this.initialClientId,
    this.initialNote,
    this.initialLines,
  });

  final AppController controller;
  final String? initialClientId;
  final String? initialNote;
  final List<({String productId, double quantity, double price})>?
  initialLines;

  @override
  State<_SaleCreateDialog> createState() => _SaleCreateDialogState();
}

class _SaleCreateDialogState extends State<_SaleCreateDialog> {
  final TextEditingController _scan = TextEditingController();
  final TextEditingController _note = TextEditingController();
  final FocusNode _scanFocus = FocusNode();
  final List<_LineDraft> _lines = [];
  String _clientId = '';
  String _error = '';
  bool _saving = false;
  int _nextKey = 1;

  @override
  void initState() {
    super.initState();
    _clientId = widget.initialClientId ?? '';
    _note.text = widget.initialNote ?? '';
    final prefilled = <_LineDraft>[];
    final byId = {
      for (final product in widget.controller.products) product.id: product,
    };
    for (final source in widget.initialLines ?? const []) {
      final product = byId[source.productId];
      if (product == null) continue;
      final line = _addLine(product: product);
      line.quantity.text = (source.quantity <= 0 ? 1 : source.quantity).toString();
      line.price.text = source.price.toStringAsFixed(2);
      prefilled.add(line);
    }
    if (prefilled.isEmpty) {
      _addLine();
    }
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
    line.price.addListener(_onChanged);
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
  double get _profit => _lines
      .where((line) => line.product != null)
      .fold(0, (sum, line) => sum + line.profit);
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
      final price = product.retailPrice;
      line.price.text = price > 0 ? price.toStringAsFixed(2) : '';
      _error = '';
    });
  }

  Client? get _selectedClient {
    for (final client in widget.controller.clients) {
      if (client.id == _clientId) return client;
    }
    return null;
  }

  Future<void> _pickClient() async {
    final client = await showDialog<Client>(
      context: context,
      barrierColor: const Color(0x800B1B33),
      builder: (context) =>
          _ClientPickerDialog(clients: widget.controller.clients),
    );
    if (client == null || !mounted) return;
    setState(() {
      _clientId = client.id;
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
          final price = found!.retailPrice;
          blank.price.text = price > 0 ? price.toStringAsFixed(2) : '';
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
    if (_clientId.isEmpty) return '请选择客户';
    final active = _lines.where((line) => line.product != null).toList();
    if (active.isEmpty) return '请至少添加一条销售明细';
    final seen = <String>{};
    for (var i = 0; i < active.length; i++) {
      final line = active[i];
      if (!seen.add(line.product!.id)) {
        return '「${line.product!.name}」重复出现，请合并为一行';
      }
      if (line.quantityValue <= 0) return '第 ${i + 1} 行数量必须大于 0';
      if (line.quantityValue > line.product!.stock) {
        return '「${line.product!.name}」库存不足，当前 ${formatQty(line.product!.stock)}';
      }
      if (line.priceValue < 0) return '第 ${i + 1} 行单价不能为负数';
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
            'price': line.priceValue,
          },
        )
        .toList();
    final result = await widget.controller.createSale(
      clientId: _clientId,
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
              Icons.point_of_sale_outlined,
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
                  '新增销售单',
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                SizedBox(height: 2),
                Text(
                  'SALES ORDER / 开单即扣库存，价格审核后确认出库',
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
              width: 52,
              child: Text(
                '客户 *',
                style: TextStyle(fontSize: 11.5, color: AppColors.muted),
              ),
            ),
            SizedBox(
              width: 280,
              height: 40,
              child: OutlinedButton(
                onPressed: _pickClient,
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
                        _selectedClient?.name ?? '选择客户',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        textAlign: TextAlign.left,
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w400,
                          color: _selectedClient == null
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
              '开单后将立即扣减库存',
              style: TextStyle(fontSize: 10, color: AppColors.warning),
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
                  child: const Row(
                    children: [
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
                      SizedBox(width: 8),
                      SizedBox(
                        width: 66,
                        child: Text(
                          '库存',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: AppColors.muted,
                          ),
                        ),
                      ),
                      SizedBox(width: 8),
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
                      SizedBox(width: 8),
                      SizedBox(
                        width: 100,
                        child: Text(
                          '售价',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: AppColors.muted,
                          ),
                        ),
                      ),
                      SizedBox(width: 8),
                      SizedBox(
                        width: 92,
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
                    itemBuilder: (context, index) => _lineRow(_lines[index]),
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
                      const Text(
                        '售价默认取零售价，可逐行调整',
                        style: TextStyle(fontSize: 10, color: AppColors.faint),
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

  Widget _lineRow(_LineDraft line) {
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
            width: 66,
            child: Text(
              line.product == null ? '—' : formatQty(line.product!.stock),
              textAlign: TextAlign.center,
              style: AppText.number.copyWith(
                fontSize: 10.5,
                color:
                    line.product != null &&
                        line.quantityValue > line.product!.stock
                    ? AppColors.danger
                    : AppColors.muted,
              ),
            ),
          ),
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
              controller: line.price,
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
            width: 92,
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
            '销售汇总',
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: AppColors.ink,
            ),
          ),
          const SizedBox(height: 14),
          _kv('明细行数', '$_filledCount 行'),
          _kv('总数量', formatQty(_totalQty)),
          _kv('预计毛利', formatMoney(_profit)),
          const Divider(height: 20),
          const Text(
            '销售合计',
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
                hintText: '送货地址、联系人、约定条款',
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
            label: Text(_saving ? '提交中…' : '创建销售单'),
          ),
          const SizedBox(height: 8),
          const Text(
            '创建后立即扣减库存并进入待价格审核；出库确认只更新物流状态。',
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

class _ClientPickerDialog extends StatefulWidget {
  const _ClientPickerDialog({required this.clients});

  final List<Client> clients;

  @override
  State<_ClientPickerDialog> createState() => _ClientPickerDialogState();
}

class _ClientPickerDialogState extends State<_ClientPickerDialog> {
  final TextEditingController _search = TextEditingController();
  String _query = '';

  List<Client> get _rows {
    final lower = _query.toLowerCase();
    if (lower.isEmpty) return widget.clients;
    return widget.clients.where((client) {
      return client.name.toLowerCase().contains(lower) ||
          client.phone.toLowerCase().contains(lower) ||
          client.email.toLowerCase().contains(lower);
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
                      '选择客户',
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
                    hintText: '搜索客户名称、电话或邮箱',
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
                        '没有匹配的客户',
                        style: TextStyle(fontSize: 12, color: AppColors.muted),
                      ),
                    )
                  : ListView.builder(
                      itemExtent: 56,
                      itemCount: rows.length,
                      itemBuilder: (context, index) {
                        final client = rows[index];
                        return InkWell(
                          onTap: () => Navigator.of(context).pop(client),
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
                                    client.name.isEmpty
                                        ? '?'
                                        : client.name.substring(0, 1),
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
                                        client.name.isEmpty
                                            ? '未命名客户'
                                            : client.name,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 12.5,
                                          color: AppColors.ink,
                                        ),
                                      ),
                                      Text(
                                        [
                                          if (client.phone.isNotEmpty)
                                            client.phone,
                                          if (client.email.isNotEmpty)
                                            client.email,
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
                '共 ${rows.length} 个客户',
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
                      '零售价',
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
                                      Text(
                                        product.barcode,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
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
                                      color: product.stock <= 0
                                          ? AppColors.danger
                                          : AppColors.ink2,
                                    ),
                                  ),
                                ),
                                SizedBox(
                                  width: 100,
                                  child: Text(
                                    formatMoney(product.retailPrice),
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
