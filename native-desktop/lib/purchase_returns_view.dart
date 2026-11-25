import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'theme.dart';

class PurchaseReturnsView extends StatefulWidget {
  const PurchaseReturnsView({super.key, required this.controller});

  final AppController controller;

  @override
  State<PurchaseReturnsView> createState() => _PurchaseReturnsViewState();
}

class _PurchaseReturnsViewState extends State<PurchaseReturnsView> {
  List<Map<String, dynamic>> _rows = const [];
  bool _loading = true;
  String? _error;
  int _page = 1;
  int _count = 0;
  double _amount = 0;
  static const int _size = 10;

  @override
  void initState() {
    super.initState();
    _load();
  }

  int get _totalPages => (_count <= 0 ? 1 : (_count + _size - 1) ~/ _size);

  double get _pageQty => _rows.fold(
    0,
    (sum, row) => sum + financeNum(row['totalQty']),
  );

  Future<void> _load([int? page]) async {
    final target = page ?? _page;
    setState(() {
      _loading = true;
      _error = null;
      _page = target;
    });
    try {
      final json = await widget.controller.api.getJson(
        'purchasereturn/list',
        query: {'page': '$target', 'items': '$_size'},
      );
      if (!mounted) return;
      final pagination = financeMap(json['pagination']);
      final summary = financeMap(json['summary']);
      final result = json['result'];
      setState(() {
        _rows = result is List
            ? result.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList()
            : const [];
        _count = (pagination['count'] as num?)?.toInt() ?? _rows.length;
        _amount = financeNum(summary['amount']);
        _loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.message;
      });
    }
  }

  Future<void> _openCreate() async {
    final saved = await showPurchaseReturnCreateDialog(
      context,
      controller: widget.controller,
    );
    if (saved == true) await _load(1);
  }

  void _openDetail(Map<String, dynamic> row) {
    showDialog<void>(
      context: context,
      builder: (context) => _ReturnDetailDialog(row: row),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: '采购退货',
          subtitle: '必须关联已入库采购单，退货金额冲减应付并扣减库存',
          count: _count,
          actions: [
            FilledButton.icon(
              onPressed: _openCreate,
              icon: const Icon(Icons.add_rounded, size: 17),
              label: const Text('新建退货单'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '退货单据',
              value: '$_count',
              hint: '累计有效退货单',
              tone: FinanceTone.brand,
              icon: Icons.assignment_return_outlined,
            ),
            FinanceMetricSpec(
              label: '累计退货金额',
              value: formatMoney(_amount),
              hint: '已冲减对应采购单应付',
              tone: FinanceTone.warn,
              icon: Icons.payments_outlined,
            ),
            FinanceMetricSpec(
              label: '本页退货数量',
              value: formatQty(_pageQty),
              hint: '当前页明细合计',
              tone: FinanceTone.ok,
              icon: Icons.numbers_rounded,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const FinanceTableHeader(
                  cells: ['退货单号', '日期', '供应商', '关联采购单', '商品 / 数量', '退货金额', '原因', '操作'],
                  flex: [12, 12, 18, 13, 14, 13, 19, 8],
                ),
                const Divider(height: 1),
                Expanded(
                  child: _loading
                      ? const FinanceEmpty(title: '正在加载退货单', loading: true)
                      : _rows.isEmpty
                      ? FinanceEmpty(
                          title: '还没有采购退货单',
                          description: _error ?? '采购单收货后如有质量问题，可在这里发起退货',
                        )
                      : ListView.builder(
                          itemExtent: 54,
                          itemCount: _rows.length,
                          itemBuilder: (context, index) {
                            final row = _rows[index];
                            return Container(
                              padding: const EdgeInsets.symmetric(horizontal: 12),
                              decoration: const BoxDecoration(
                                border: Border(
                                  bottom: BorderSide(color: AppColors.borderSoft),
                                ),
                              ),
                              child: Row(
                                children: [
                                  Expanded(
                                    flex: 12,
                                    child: Text(
                                      '#${financeNumberText(row['number'])}',
                                      style: const TextStyle(
                                        fontSize: 11,
                                        fontWeight: FontWeight.w600,
                                        color: AppColors.ink,
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 12,
                                    child: Text(
                                      financeDay(row['date']),
                                      style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 18,
                                    child: Text(
                                      financeText(row['supplierName'], fallback: '—'),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(fontSize: 11, color: AppColors.ink2),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 13,
                                    child: Text(
                                      financeText(row['purchaseNumber']).isEmpty
                                          ? '历史单未关联'
                                          : '#${financeNumberText(row['purchaseNumber'])}',
                                      style: TextStyle(
                                        fontSize: 10,
                                        color: financeText(row['purchaseNumber']).isEmpty
                                            ? AppColors.faint
                                            : AppColors.ink2,
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 14,
                                    child: Column(
                                      mainAxisAlignment: MainAxisAlignment.center,
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          formatQty(financeNum(row['totalQty'])),
                                          style: const TextStyle(
                                            fontSize: 11,
                                            fontWeight: FontWeight.w600,
                                            color: AppColors.ink,
                                          ),
                                        ),
                                        Text(
                                          '${(row['itemCount'] as num?)?.toInt() ?? 0} 个规格',
                                          style: const TextStyle(fontSize: 9, color: AppColors.faint),
                                        ),
                                      ],
                                    ),
                                  ),
                                  Expanded(
                                    flex: 13,
                                    child: Text(
                                      formatMoney(financeNum(row['totalAmount'])),
                                      style: const TextStyle(
                                        fontSize: 11,
                                        fontWeight: FontWeight.w600,
                                        color: AppColors.warning,
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 19,
                                    child: Text(
                                      financeText(row['note'], fallback: '—'),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(fontSize: 10, color: AppColors.faint),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 8,
                                    child: TextButton(
                                      onPressed: () => _openDetail(row),
                                      style: TextButton.styleFrom(
                                        minimumSize: const Size(0, 28),
                                        padding: EdgeInsets.zero,
                                      ),
                                      child: const Text('明细', style: TextStyle(fontSize: 10.5)),
                                    ),
                                  ),
                                ],
                              ),
                            );
                          },
                        ),
                ),
                const Divider(height: 1),
                FinancePager(
                  page: _page,
                  totalPages: _totalPages,
                  size: _size,
                  onPrev: _page > 1 && !_loading ? () => _load(_page - 1) : null,
                  onNext: _page < _totalPages && !_loading ? () => _load(_page + 1) : null,
                  onSize: (_) {},
                  left: Text(
                    _error ?? '退货单按日期倒序，金额已进入供应商往来',
                    style: const TextStyle(fontSize: 9.5, color: AppColors.faint),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _ReturnDetailDialog extends StatelessWidget {
  const _ReturnDetailDialog({required this.row});

  final Map<String, dynamic> row;

  @override
  Widget build(BuildContext context) {
    final items = row['items'] is List
        ? (row['items'] as List).whereType<Map>().map((e) => e.cast<String, dynamic>()).toList()
        : const <Map<String, dynamic>>[];
    return FinanceDialogShell(
      width: 620,
      title: '退货单 #${financeNumberText(row['number'])}',
      subtitle:
          '${financeText(row['supplierName'], fallback: '—')} · ${financeDay(row['date'])}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: _InfoTile(
                  label: '关联采购单',
                  value: financeText(row['purchaseNumber']).isEmpty
                      ? '历史单未关联'
                      : '#${financeNumberText(row['purchaseNumber'])}',
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _InfoTile(
                  label: '退货金额',
                  value: formatMoney(financeNum(row['totalAmount'])),
                  valueColor: AppColors.warning,
                ),
              ),
            ],
          ),
          if (financeText(row['note']).isNotEmpty) ...[
            const SizedBox(height: 10),
            Text(
              '原因：${financeText(row['note'])}',
              style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
          ],
          const SizedBox(height: 14),
          Text(
            '退货明细（${items.length} 个规格）',
            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppColors.ink),
          ),
          const SizedBox(height: 8),
          const FinanceTableHeader(
            cells: ['商品', '数量', '进价', '金额'],
            flex: [30, 12, 15, 18],
          ),
          const Divider(height: 1),
          for (final item in items)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: const BoxDecoration(
                border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
              ),
              child: Row(
                children: [
                  Expanded(
                    flex: 30,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          financeText(item['name'], fallback: '—'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 11, color: AppColors.ink),
                        ),
                        Text(
                          financeText(item['barcode']),
                          style: const TextStyle(fontSize: 9, color: AppColors.faint),
                        ),
                      ],
                    ),
                  ),
                  Expanded(
                    flex: 12,
                    child: Text(formatQty(financeNum(item['quantity'])), style: const TextStyle(fontSize: 10.5)),
                  ),
                  Expanded(
                    flex: 15,
                    child: Text(formatMoney(financeNum(item['costPrice'])), style: const TextStyle(fontSize: 10.5)),
                  ),
                  Expanded(
                    flex: 18,
                    child: Text(
                      formatMoney(financeNum(item['amount'])),
                      style: const TextStyle(fontSize: 10.5, color: AppColors.warning),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _InfoTile extends StatelessWidget {
  const _InfoTile({required this.label, required this.value, this.valueColor});

  final String label;
  final String value;
  final Color? valueColor;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(7),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: const TextStyle(fontSize: 9.5, color: AppColors.muted)),
          const SizedBox(height: 2),
          Text(
            value,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: valueColor ?? AppColors.ink,
            ),
          ),
        ],
      ),
    );
  }
}

class _EligibleLine {
  _EligibleLine({
    required this.product,
    required this.name,
    required this.barcode,
    required this.purchasedQty,
    required this.returnedQty,
    required this.remaining,
    required this.costPrice,
  }) : quantity = TextEditingController(text: '0');

  final String product;
  final String name;
  final String barcode;
  final double purchasedQty;
  final double returnedQty;
  final double remaining;
  final double costPrice;
  final TextEditingController quantity;

  double get qty => double.tryParse(quantity.text.trim()) ?? 0;

  void dispose() => quantity.dispose();
}

Future<bool?> showPurchaseReturnCreateDialog(
  BuildContext context, {
  required AppController controller,
}) {
  return showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _PurchaseReturnCreateDialog(controller: controller),
  );
}

class _PurchaseReturnCreateDialog extends StatefulWidget {
  const _PurchaseReturnCreateDialog({required this.controller});

  final AppController controller;

  @override
  State<_PurchaseReturnCreateDialog> createState() => _PurchaseReturnCreateDialogState();
}

class _PurchaseReturnCreateDialogState extends State<_PurchaseReturnCreateDialog> {
  final TextEditingController _note = TextEditingController();
  final TextEditingController _date = TextEditingController();
  final List<_EligibleLine> _lines = [];

  List<Map<String, dynamic>> _purchases = const [];
  bool _loadingPurchases = true;
  bool _loadingEligible = false;
  bool _saving = false;
  String _purchaseId = '';
  String _supplierId = '';
  String? _error;

  double get _total =>
      _lines.fold(0, (sum, line) => sum + line.qty * line.costPrice);

  int get _filledCount =>
      _lines.where((line) => line.qty > 0).length;

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    _date.text =
        '${now.year.toString().padLeft(4, '0')}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}';
    _loadPurchases();
  }

  @override
  void dispose() {
    _note.dispose();
    _date.dispose();
    for (final line in _lines) {
      line.dispose();
    }
    super.dispose();
  }

  Future<void> _loadPurchases() async {
    try {
      final json = await widget.controller.api.getJson(
        'purchase/list',
        query: {'page': '1', 'items': '200', 'status': 'received'},
      );
      if (!mounted) return;
      final result = json['result'];
      setState(() {
        _purchases = result is List
            ? result
                .whereType<Map>()
                .map((e) => e.cast<String, dynamic>())
                .where((row) => financeText(row['status']) == 'received')
                .toList()
            : const [];
        _loadingPurchases = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _loadingPurchases = false;
        _error = e.message;
      });
    }
  }

  Future<void> _selectPurchase(String id) async {
    setState(() {
      _purchaseId = id;
      _supplierId = '';
      _error = null;
      for (final line in _lines) {
        line.dispose();
      }
      _lines.clear();
    });
    if (id.isEmpty) return;
    final purchase = _purchases.firstWhere(
      (row) => financeText(row['_id']) == id,
      orElse: () => const {},
    );
    final supplier = purchase['supplier'];
    _supplierId = supplier is Map
        ? financeText(supplier['_id'])
        : financeText(supplier);
    setState(() => _loadingEligible = true);
    try {
      final json = await widget.controller.api.getJson(
        'purchasereturn/eligible',
        query: {'purchase': id},
      );
      if (!mounted) return;
      final data = financeMap(json['result']);
      final rawItems = data['items'];
      final items = rawItems is List
          ? rawItems.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList()
          : const <Map<String, dynamic>>[];
      setState(() {
        _lines.addAll([
          for (final item in items)
            if (financeNum(item['remaining']) > 0)
              _EligibleLine(
                product: financeText(item['product']),
                name: financeText(item['name'], fallback: '—'),
                barcode: financeText(item['barcode']),
                purchasedQty: financeNum(item['purchasedQty']),
                returnedQty: financeNum(item['returnedQty']),
                remaining: financeNum(item['remaining']),
                costPrice: financeNum(item['costPrice']),
              ),
        ]);
        _loadingEligible = false;
        if (_supplierId.isEmpty) {
          _supplierId = financeText(data['purchase'] is Map
              ? financeMap(data['purchase'])['supplier']
              : '');
        }
        if (_lines.isEmpty) _error = '该采购单的商品已全部退回';
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _loadingEligible = false;
        _error = e.message;
      });
    }
  }

  Future<void> _submit() async {
    if (_saving) return;
    if (_purchaseId.isEmpty) {
      setState(() => _error = '请选择关联的已入库采购单');
      return;
    }
    final items = _lines.where((line) => line.qty > 0).toList();
    if (items.isEmpty) {
      setState(() => _error = '请至少填写一条退货数量');
      return;
    }
    for (final line in items) {
      if (line.qty > line.remaining + 0.005) {
        setState(() => _error = '「${line.name}」可退数量仅 ${formatQty(line.remaining)}');
        return;
      }
    }
    final date = DateTime.tryParse(_date.text.trim());
    if (date == null) {
      setState(() => _error = '退货日期格式应为 YYYY-MM-DD');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final json = await widget.controller.api.postJson(
        'purchasereturn/create',
        body: {
          'supplier': _supplierId,
          'purchase': _purchaseId,
          'date': date.toIso8601String(),
          'items': [
            for (final line in items)
              {'product': line.product, 'quantity': line.qty},
          ],
          'note': _note.text.trim(),
        },
      );
      await widget.controller.refresh(silent: true);
      if (!mounted) return;
      Navigator.of(context).pop(true);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            financeText(json['message'], fallback: '采购退货单创建成功'),
          ),
          behavior: SnackBarBehavior.floating,
          width: 460,
        ),
      );
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return FinanceDialogShell(
      width: 900,
      title: '新建采购退货单',
      subtitle: '关联已入库采购单，进价由采购单反算，库存与应付同步冲减',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                flex: 3,
                child: _label(
                  '关联采购单 *',
                  _loadingPurchases
                      ? const LinearProgressIndicator(minHeight: 2)
                      : Container(
                          height: 36,
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                          decoration: BoxDecoration(
                            border: Border.all(color: AppColors.border),
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: DropdownButtonHideUnderline(
                            child: DropdownButton<String>(
                              value: _purchaseId.isEmpty ? null : _purchaseId,
                              isExpanded: true,
                              style: const TextStyle(fontSize: 11, color: AppColors.ink2),
                              hint: const Text('选择已入库采购单', style: TextStyle(fontSize: 11)),
                              items: [
                                for (final purchase in _purchases)
                                  DropdownMenuItem(
                                    value: financeText(purchase['_id']),
                                    child: Text(
                                      '#${financeNumberText(purchase['number'])} · ${financeText(purchase['supplier'] is Map ? financeMap(purchase['supplier'])['name'] : '', fallback: '未指定')}',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                              ],
                              onChanged: _loadingEligible
                                  ? null
                                  : (value) {
                                      if (value != null) _selectPurchase(value);
                                    },
                            ),
                          ),
                        ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                flex: 1,
                child: _label(
                  '退货日期',
                  _textField(_date, hint: 'YYYY-MM-DD'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                flex: 2,
                child: _label(
                  '退货原因',
                  _textField(_note, hint: '质量问题、超采等'),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              const Text(
                '退货明细',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppColors.ink),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  _purchaseId.isEmpty
                      ? '先选择采购单，再按可退数量填写'
                      : '共 $_filledCount 行待退，合计 ${formatMoney(_total)}',
                  style: const TextStyle(fontSize: 9.5, color: AppColors.faint),
                ),
              ),
              if (_loadingEligible)
                const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
            ],
          ),
          const SizedBox(height: 8),
          Container(
            constraints: const BoxConstraints(maxHeight: 290),
            decoration: BoxDecoration(
              border: Border.all(color: AppColors.border),
              borderRadius: BorderRadius.circular(7),
            ),
            clipBehavior: Clip.antiAlias,
            child: _lines.isEmpty
                ? SizedBox(
                    height: 120,
                    child: FinanceEmpty(
                      title: _loadingEligible ? '正在读取可退明细' : '暂无可退商品',
                      description: _loadingEligible ? '' : '该采购单未选择、未入库或商品已全部退回',
                      loading: _loadingEligible,
                    ),
                  )
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const FinanceTableHeader(
                        cells: ['商品', '已入库', '已退', '可退', '本次数量', '进价', '小计'],
                        flex: [30, 10, 9, 9, 12, 11, 13],
                      ),
                      const Divider(height: 1),
                      Flexible(
                        child: ListView.builder(
                          shrinkWrap: true,
                          itemExtent: 48,
                          itemCount: _lines.length,
                          itemBuilder: (context, index) {
                            final line = _lines[index];
                            return Container(
                              padding: const EdgeInsets.symmetric(horizontal: 12),
                              decoration: const BoxDecoration(
                                border: Border(
                                  bottom: BorderSide(color: AppColors.borderSoft),
                                ),
                              ),
                              child: Row(
                                children: [
                                  Expanded(
                                    flex: 30,
                                    child: Column(
                                      mainAxisAlignment: MainAxisAlignment.center,
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          line.name,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(fontSize: 10.5, color: AppColors.ink),
                                        ),
                                        Text(
                                          line.barcode,
                                          style: const TextStyle(fontSize: 8.5, color: AppColors.faint),
                                        ),
                                      ],
                                    ),
                                  ),
                                  Expanded(
                                    flex: 10,
                                    child: Text(
                                      formatQty(line.purchasedQty),
                                      style: const TextStyle(fontSize: 10, color: AppColors.muted),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 9,
                                    child: Text(
                                      formatQty(line.returnedQty),
                                      style: const TextStyle(fontSize: 10, color: AppColors.muted),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 9,
                                    child: Row(
                                      children: [
                                        Text(
                                          formatQty(line.remaining),
                                          style: const TextStyle(fontSize: 10, color: AppColors.ink2),
                                        ),
                                        InkWell(
                                          onTap: () {
                                            setState(() => line.quantity.text = formatQty(line.remaining));
                                          },
                                          child: const Padding(
                                            padding: EdgeInsets.symmetric(horizontal: 3),
                                            child: Text(
                                              '全退',
                                              style: TextStyle(fontSize: 8.5, color: AppColors.brand),
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  Expanded(
                                    flex: 12,
                                    child: SizedBox(
                                      height: 28,
                                      child: TextField(
                                        controller: line.quantity,
                                        onChanged: (_) => setState(() => _error = null),
                                        textAlign: TextAlign.right,
                                        style: const TextStyle(fontSize: 10.5),
                                        decoration: const InputDecoration(
                                          isDense: true,
                                          contentPadding: EdgeInsets.symmetric(horizontal: 5, vertical: 6),
                                          border: OutlineInputBorder(),
                                        ),
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 11,
                                    child: Text(
                                      formatMoney(line.costPrice),
                                      style: const TextStyle(fontSize: 10, color: AppColors.muted),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 13,
                                    child: Text(
                                      formatMoney(line.qty * line.costPrice),
                                      style: const TextStyle(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w600,
                                        color: AppColors.warning,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            );
                          },
                        ),
                      ),
                    ],
                  ),
          ),
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(
              _error!,
              style: const TextStyle(fontSize: 10.5, color: AppColors.danger),
            ),
          ],
        ],
      ),
      footer: Row(
        children: [
          const Expanded(
            child: Text(
              '退货金额不得超过采购单剩余可退金额，提交后立即回滚库存成本。',
              style: TextStyle(fontSize: 9.5, color: AppColors.faint),
            ),
          ),
          TextButton(
            onPressed: _saving ? null : () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          const SizedBox(width: 8),
          FilledButton(
            onPressed: _saving ? null : _submit,
            child: Text(_saving ? '提交中…' : '创建退货单'),
          ),
        ],
      ),
    );
  }

  Widget _label(String label, Widget child) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: const TextStyle(fontSize: 9.5, color: AppColors.muted)),
        const SizedBox(height: 4),
        child,
      ],
    );
  }

  Widget _textField(TextEditingController controller, {String hint = ''}) {
    return SizedBox(
      height: 36,
      child: TextField(
        controller: controller,
        onChanged: (_) => setState(() => _error = null),
        style: const TextStyle(fontSize: 11),
        decoration: InputDecoration(
          hintText: hint,
          isDense: true,
          contentPadding: const EdgeInsets.symmetric(horizontal: 8, vertical: 9),
          border: const OutlineInputBorder(),
        ),
      ),
    );
  }
}
