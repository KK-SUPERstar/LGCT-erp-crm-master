import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'theme.dart';

class SalesQuoteView extends StatefulWidget {
  const SalesQuoteView({super.key, required this.controller});

  final AppController controller;

  @override
  State<SalesQuoteView> createState() => _SalesQuoteViewState();
}

class _SalesQuoteViewState extends State<SalesQuoteView> {
  final TextEditingController _search = TextEditingController();
  List<Map<String, dynamic>> _rows = const [];
  bool _loading = true;
  String? _error;
  String _chip = 'all';

  @override
  void initState() {
    super.initState();
    _search.addListener(_onSearch);
    _load();
  }

  void _onSearch() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final json = await widget.controller.api.getJson('quote/list');
      if (!mounted) return;
      setState(() {
        _rows = financeRows(json['result']);
        _loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  double get _amount => _rows.fold(
    0,
    (sum, row) => sum + financeNum(row['totalAmount']),
  );

  int get _pending => _rows
      .where((row) => financeText(row['status'], fallback: 'pending') == 'pending')
      .length;

  int get _approved => _rows
      .where((row) => financeText(row['status']) == 'approved')
      .length;

  List<Map<String, dynamic>> get _filtered {
    var rows = _rows;
    if (_chip != 'all') {
      rows = rows
          .where(
            (row) =>
                financeText(row['status'], fallback: 'pending') == _chip,
          )
          .toList();
    }
    final keyword = _search.text.trim().toLowerCase();
    if (keyword.isNotEmpty) {
      rows = rows
          .where((row) {
            final client = financeMap(row['client']);
            return '${financeNumberText(row['number'], fallback: '')}'
                    '${financeText(client['name'], fallback: '')}'
                .toLowerCase()
                .contains(keyword);
          })
          .toList();
    }
    return rows;
  }

  Future<void> _create() async {
    final saved = await showQuoteCreateDialog(
      context,
      controller: widget.controller,
    );
    if (!mounted || saved != true) return;
    _snack('报价单创建成功，等待财务审核');
    await _load();
  }

  Future<void> _delete(Map<String, dynamic> row) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除报价单'),
        content: Text('确认删除报价单 #${financeNumberText(row['number'])}？'),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      await widget.controller.api.deleteJson('quote/delete/${row['_id']}');
      if (!mounted) return;
      _snack('报价单已删除');
      await _load();
    } on ApiException catch (e) {
      if (mounted) _snack(e.message, error: true);
    }
  }

  void _snack(String message, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        behavior: SnackBarBehavior.floating,
        width: 420,
        backgroundColor: error ? AppColors.danger : AppColors.ink,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: '客户报价',
          subtitle: '新建报价并跟踪审核；通过后可在财务中心转销售单或发票',
          count: _rows.length,
          actions: [
            FilledButton.icon(
              onPressed: _create,
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 34),
                padding: const EdgeInsets.symmetric(horizontal: 12),
              ),
              icon: const Icon(Icons.add_rounded, size: 17),
              label: const Text('新建报价单'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '报价总额',
              value: formatMoney(_amount),
              hint: '全部报价单合计',
              tone: FinanceTone.brand,
              icon: Icons.request_quote_outlined,
            ),
            FinanceMetricSpec(
              label: '待审核',
              value: '$_pending',
              hint: _pending > 0 ? '等待财务审核' : '没有待审报价',
              tone: _pending > 0 ? FinanceTone.warn : FinanceTone.ok,
              icon: Icons.pending_actions_outlined,
            ),
            FinanceMetricSpec(
              label: '已通过',
              value: '$_approved',
              hint: '可转销售单或发票',
              tone: FinanceTone.ok,
              icon: Icons.task_alt_rounded,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
                  child: Row(
                    children: [
                      SizedBox(
                        width: 230,
                        height: 32,
                        child: TextField(
                          controller: _search,
                          style: const TextStyle(fontSize: 12),
                          decoration: const InputDecoration(
                            hintText: '搜索单号 / 客户',
                            prefixIcon: Icon(Icons.search_rounded, size: 16),
                            contentPadding: EdgeInsets.symmetric(
                              horizontal: 9,
                              vertical: 7,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      FinanceChip(
                        label: '全部',
                        selected: _chip == 'all',
                        count: _rows.length,
                        onTap: () => setState(() => _chip = 'all'),
                      ),
                      const SizedBox(width: 6),
                      FinanceChip(
                        label: '待审核',
                        selected: _chip == 'pending',
                        count: _pending,
                        onTap: () => setState(() => _chip = 'pending'),
                      ),
                      const SizedBox(width: 6),
                      FinanceChip(
                        label: '已通过',
                        selected: _chip == 'approved',
                        count: _approved,
                        onTap: () => setState(() => _chip = 'approved'),
                      ),
                      const SizedBox(width: 6),
                      FinanceChip(
                        label: '已驳回',
                        selected: _chip == 'rejected',
                        onTap: () => setState(() => _chip = 'rejected'),
                      ),
                      const Spacer(),
                      Text(
                        '审核与转单在「财务中心 · 客户报价」完成',
                        style: const TextStyle(
                          fontSize: 9.5,
                          color: AppColors.faint,
                        ),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1),
                const FinanceTableHeader(
                  cells: ['单号', '客户', '明细', '有效期', '报价金额', '审核', '备注', '操作'],
                  flex: [1, 2, 1, 1, 1, 1, 2, 1],
                ),
                const Divider(height: 1),
                Expanded(child: _body()),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _body() {
    if (_loading && _rows.isEmpty) {
      return const FinanceEmpty(title: '正在加载报价单', loading: true);
    }
    if (_error != null) {
      return FinanceEmpty(
        title: '报价单加载失败',
        description: _error!,
        icon: Icons.cloud_off_outlined,
      );
    }
    final rows = _filtered;
    if (rows.isEmpty) {
      return const FinanceEmpty(
        title: '暂无报价单',
        description: '点击右上角新建报价单，客户确认后可转销售订单',
      );
    }
    return Scrollbar(
      child: ListView.builder(
        itemExtent: 52,
        itemCount: rows.length,
        itemBuilder: (context, index) => _row(rows[index]),
      ),
    );
  }

  Widget _row(Map<String, dynamic> row) {
    final status = financeText(row['status'], fallback: 'pending');
    final client = financeMap(row['client']);
    final items = financeRows(row['items']);
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: () => _openDetail(row),
        hoverColor: const Color(0xFFF4F8FF),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          decoration: const BoxDecoration(
            border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
          ),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  '#${financeNumberText(row['number'])}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppText.mono.copyWith(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              Expanded(
                flex: 2,
                child: Text(
                  financeText(client['name'], fallback: '—'),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 11.5),
                ),
              ),
              Expanded(
                child: Text(
                  '${items.length} 行',
                  style: AppText.number.copyWith(
                    fontSize: 10.5,
                    color: AppColors.muted,
                  ),
                ),
              ),
              Expanded(
                child: Text(
                  financeDay(row['validTo']),
                  style: AppText.number.copyWith(
                    fontSize: 10.5,
                    color: AppColors.muted,
                  ),
                ),
              ),
              Expanded(
                child: Text(
                  formatMoney(financeNum(row['totalAmount'])),
                  style: AppText.number.copyWith(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              Expanded(
                child: FinancePill(
                  text: switch (status) {
                    'approved' => '已通过',
                    'rejected' => '已驳回',
                    'draft' => '草稿',
                    _ => '待审核',
                  },
                  tone: switch (status) {
                    'approved' => FinanceTone.ok,
                    'rejected' => FinanceTone.bad,
                    'draft' => FinanceTone.neutral,
                    _ => FinanceTone.warn,
                  },
                ),
              ),
              Expanded(
                flex: 2,
                child: Text(
                  financeText(row['note']),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
                ),
              ),
              Expanded(
                child: Align(
                  alignment: Alignment.centerRight,
                  child: TextButton(
                    onPressed: () => _delete(row),
                    style: TextButton.styleFrom(
                      minimumSize: const Size(0, 30),
                      padding: const EdgeInsets.symmetric(horizontal: 5),
                      foregroundColor: AppColors.danger,
                    ),
                    child: const Text(
                      '删除',
                      style: TextStyle(fontSize: 10.5),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _openDetail(Map<String, dynamic> row) async {
    await showDialog<void>(
      context: context,
      builder: (context) => FinanceDialogShell(
        title: '报价单 #${financeNumberText(row['number'])}',
        subtitle:
            '${financeText(financeMap(row['client'])['name'])} · '
            '${formatMoney(financeNum(row['totalAmount']))}',
        width: 700,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: FinanceFieldTile(
                    label: '有效期至',
                    value: financeDay(row['validTo']),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: FinanceFieldTile(
                    label: '审核状态',
                    value: switch (financeText(row['status'], fallback: 'pending')) {
                      'approved' => '已通过',
                      'rejected' => '已驳回',
                      _ => '待审核',
                    },
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: FinanceFieldTile(
                    label: '明细行数',
                    value: '${financeRows(row['items']).length}',
                  ),
                ),
              ],
            ),
            if (financeText(row['note'], fallback: '').isNotEmpty) ...[
              const SizedBox(height: 8),
              FinanceFieldTile(
                label: '备注',
                value: financeText(row['note']),
                wide: true,
              ),
            ],
            const SizedBox(height: 12),
            const FinanceTableHeader(
              cells: ['商品', '数量', '单价', '小计'],
              flex: [4, 1, 1, 1],
            ),
            const Divider(height: 1),
            for (final item in financeRows(row['items']))
              Container(
                height: 40,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: const BoxDecoration(
                  border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
                ),
                child: Row(
                  children: [
                    Expanded(
                      flex: 4,
                      child: Text(
                        financeText(item['name'], fallback: '商品'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 11),
                      ),
                    ),
                    Expanded(
                      child: Text(
                        formatQty(financeNum(item['quantity'])),
                        style: AppText.number.copyWith(fontSize: 10.5),
                      ),
                    ),
                    Expanded(
                      child: Text(
                        formatMoney(financeNum(item['price'])),
                        style: AppText.number.copyWith(fontSize: 10.5),
                      ),
                    ),
                    Expanded(
                      child: Text(
                        formatMoney(financeNum(item['amount'])),
                        style: AppText.number.copyWith(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _QuoteLine {
  _QuoteLine({
    required this.productId,
    required this.name,
    required this.price,
  }) : qty = TextEditingController(text: '1'),
       unitPrice = TextEditingController(text: price.toStringAsFixed(2));

  final String productId;
  final String name;
  final double price;
  final TextEditingController qty;
  final TextEditingController unitPrice;

  double get quantity => double.tryParse(qty.text) ?? 0;
  double get priceValue => double.tryParse(unitPrice.text) ?? 0;

  void dispose() {
    qty.dispose();
    unitPrice.dispose();
  }
}

Future<bool?> showQuoteCreateDialog(
  BuildContext context, {
  required AppController controller,
}) {
  return showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (context) => _QuoteCreateDialog(controller: controller),
  );
}

class _QuoteCreateDialog extends StatefulWidget {
  const _QuoteCreateDialog({required this.controller});

  final AppController controller;

  @override
  State<_QuoteCreateDialog> createState() => _QuoteCreateDialogState();
}

class _QuoteCreateDialogState extends State<_QuoteCreateDialog> {
  final TextEditingController _note = TextEditingController();
  final TextEditingController _validTo = TextEditingController();
  List<Map<String, dynamic>> _clients = const [];
  List<Map<String, dynamic>> _products = const [];
  List<_QuoteLine> _lines = const [];
  String _clientId = '';
  String _validType = 'date';
  bool _loading = true;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _validTo.text = formatDay(DateTime.now().add(const Duration(days: 7)));
    _load();
  }

  @override
  void dispose() {
    _note.dispose();
    _validTo.dispose();
    for (final line in _lines) {
      line.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final results = await Future.wait([
        widget.controller.api.getJson('client/listAll'),
        widget.controller.api.getJson('product/listAll'),
      ]);
      if (!mounted) return;
      setState(() {
        _clients = financeRows(results[0]['result']);
        _products = financeRows(results[1]['result']);
        _loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  double get _total =>
      _lines.fold(0, (sum, line) => sum + line.quantity * line.priceValue);

  Future<void> _pickProduct() async {
    final product = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => _SalesProductPickerDialog(products: _products),
    );
    if (product == null || !mounted) return;
    final id = financeText(product['_id']);
    final exists = _lines.any((line) => line.productId == id);
    if (exists) {
      final line = _lines.firstWhere((line) => line.productId == id);
      line.qty.text = '${line.quantity + 1}';
    } else {
      _lines = [
        ..._lines,
        _QuoteLine(
          productId: id,
          name: financeText(product['name'], fallback: '商品'),
          price: financeNum(product['retailPrice']),
        ),
      ];
    }
    setState(() {});
  }

  void _removeLine(_QuoteLine line) {
    line.dispose();
    setState(() => _lines = _lines.where((item) => item != line).toList());
  }

  Future<void> _submit() async {
    if (_clientId.isEmpty) {
      setState(() => _error = '请选择客户');
      return;
    }
    final items = _lines
        .where((line) => line.productId.isNotEmpty && line.quantity > 0)
        .map(
          (line) => {
            'product': line.productId,
            'quantity': line.quantity,
            'price': line.priceValue,
          },
        )
        .toList();
    if (items.isEmpty) {
      setState(() => _error = '请至少添加一条报价明细');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.controller.api.postJson(
        'quote/create',
        body: {
          'client': _clientId,
          'items': items,
          'validType': _validType,
          'validTo': _validTo.text.trim().isEmpty
              ? null
              : '${_validTo.text.trim()}T00:00:00.000Z',
          'note': _note.text.trim(),
          'date': DateTime.now().toUtc().toIso8601String(),
        },
      );
      if (mounted) Navigator.of(context).pop(true);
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
      title: '新建报价单',
      subtitle: '填写客户、有效期与明细，提交后进入财务审核',
      width: 760,
      footer: Row(
        children: [
          Text(
            '合计 ${formatMoney(_total)}',
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
          ),
          const Spacer(),
          OutlinedButton(
            onPressed: _saving ? null : () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          const SizedBox(width: 8),
          FilledButton(
            onPressed: _saving || _loading ? null : _submit,
            child: Text(_saving ? '提交中…' : '创建报价单'),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_loading)
            const Padding(
              padding: EdgeInsets.only(bottom: 10),
              child: LinearProgressIndicator(minHeight: 2),
            ),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      '客户',
                      style: TextStyle(
                        fontSize: 10.5,
                        color: AppColors.muted,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Container(
                      height: 38,
                      padding: const EdgeInsets.symmetric(horizontal: 9),
                      decoration: BoxDecoration(
                        color: AppColors.surface,
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: AppColors.border),
                      ),
                      child: DropdownButtonHideUnderline(
                        child: DropdownButton<String>(
                          value: _clients.any(
                            (client) => financeText(client['_id']) == _clientId,
                          )
                              ? _clientId
                              : null,
                          isExpanded: true,
                          hint: const Text(
                            '选择客户',
                            style: TextStyle(
                              fontSize: 11.5,
                              color: AppColors.faint,
                            ),
                          ),
                          style: const TextStyle(
                            fontSize: 11.5,
                            color: AppColors.ink,
                          ),
                          items: [
                            for (final client in _clients)
                              DropdownMenuItem(
                                value: financeText(client['_id']),
                                child: Text(
                                  financeText(client['name']),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                          ],
                          onChanged: (value) {
                            if (value != null) {
                              setState(() => _clientId = value);
                            }
                          },
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              SizedBox(
                width: 150,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      '有效期类型',
                      style: TextStyle(
                        fontSize: 10.5,
                        color: AppColors.muted,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Container(
                      height: 38,
                      padding: const EdgeInsets.symmetric(horizontal: 9),
                      decoration: BoxDecoration(
                        color: AppColors.surface,
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: AppColors.border),
                      ),
                      child: DropdownButtonHideUnderline(
                        child: DropdownButton<String>(
                          value: _validType,
                          isExpanded: true,
                          style: const TextStyle(
                            fontSize: 11.5,
                            color: AppColors.ink,
                          ),
                          items: const [
                            DropdownMenuItem(value: 'date', child: Text('固定日期')),
                            DropdownMenuItem(value: 'days', child: Text('按天数')),
                          ],
                          onChanged: (value) {
                            if (value != null) {
                              setState(() => _validType = value);
                            }
                          },
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      '有效期至',
                      style: TextStyle(
                        fontSize: 10.5,
                        color: AppColors.muted,
                      ),
                    ),
                    const SizedBox(height: 4),
                    SizedBox(
                      height: 38,
                      child: TextField(
                        controller: _validTo,
                        style: const TextStyle(fontSize: 11.5),
                        decoration: const InputDecoration(
                          hintText: 'YYYY-MM-DD',
                          contentPadding: EdgeInsets.symmetric(
                            horizontal: 9,
                            vertical: 7,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (_lines.isNotEmpty) ...[
            const FinanceTableHeader(
              cells: ['商品', '数量', '单价', '小计', ''],
              flex: [4, 1, 1, 1, 1],
            ),
            const Divider(height: 1),
          ],
          for (final line in _lines)
            Container(
              padding: const EdgeInsets.symmetric(vertical: 7),
              decoration: const BoxDecoration(
                border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
              ),
              child: Row(
                children: [
                  Expanded(
                    flex: 4,
                    child: Text(
                      line.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 11.5),
                    ),
                  ),
                  Expanded(
                    child: SizedBox(
                      height: 30,
                      child: TextField(
                        controller: line.qty,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        style: const TextStyle(fontSize: 10.5),
                        onChanged: (_) => setState(() {}),
                        decoration: const InputDecoration(
                          contentPadding: EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 4,
                          ),
                        ),
                      ),
                    ),
                  ),
                  Expanded(
                    child: SizedBox(
                      height: 30,
                      child: TextField(
                        controller: line.unitPrice,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        style: const TextStyle(fontSize: 10.5),
                        onChanged: (_) => setState(() {}),
                        decoration: const InputDecoration(
                          contentPadding: EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 4,
                          ),
                        ),
                      ),
                    ),
                  ),
                  Expanded(
                    child: Text(
                      formatMoney(line.quantity * line.priceValue),
                      style: AppText.number.copyWith(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  Expanded(
                    child: IconButton(
                      onPressed: () => _removeLine(line),
                      visualDensity: VisualDensity.compact,
                      iconSize: 15,
                      padding: EdgeInsets.zero,
                      constraints: const BoxConstraints(
                        minWidth: 26,
                        minHeight: 26,
                      ),
                      icon: const Icon(
                        Icons.delete_outline_rounded,
                        color: AppColors.danger,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          const SizedBox(height: 8),
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton.icon(
              onPressed: _loading ? null : _pickProduct,
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, 32),
              ),
              icon: const Icon(Icons.add_rounded, size: 15),
              label: const Text(
                '添加商品明细',
                style: TextStyle(fontSize: 10.5),
              ),
            ),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _note,
            minLines: 2,
            maxLines: 3,
            style: const TextStyle(fontSize: 12),
            decoration: const InputDecoration(
              labelText: '备注',
              hintText: '交期、运输、折扣说明',
            ),
          ),
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(
              _error!,
              style: const TextStyle(fontSize: 11, color: AppColors.danger),
            ),
          ],
        ],
      ),
    );
  }
}

class _SalesProductPickerDialog extends StatefulWidget {
  const _SalesProductPickerDialog({required this.products});

  final List<Map<String, dynamic>> products;

  @override
  State<_SalesProductPickerDialog> createState() =>
      _SalesProductPickerDialogState();
}

class _SalesProductPickerDialogState
    extends State<_SalesProductPickerDialog> {
  final TextEditingController _search = TextEditingController();
  List<Map<String, dynamic>> _results = const [];

  @override
  void initState() {
    super.initState();
    _results = widget.products;
    _search.addListener(_filter);
  }

  void _filter() {
    final keyword = _search.text.trim().toLowerCase();
    setState(() {
      _results = keyword.isEmpty
          ? widget.products
          : widget.products.where((product) {
              return '${financeText(product['name'], fallback: '')}'
                      '${financeText(product['barcode'], fallback: '')}'
                  .toLowerCase()
                  .contains(keyword);
            }).toList();
    });
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return FinanceDialogShell(
      title: '选择商品',
      subtitle: '共 ${widget.products.length} 个商品，可按名称或条码搜索',
      width: 560,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            height: 34,
            child: TextField(
              controller: _search,
              autofocus: true,
              style: const TextStyle(fontSize: 12),
              decoration: const InputDecoration(
                hintText: '搜索商品名称或条码',
                prefixIcon: Icon(Icons.search_rounded, size: 16),
                contentPadding: EdgeInsets.symmetric(
                  horizontal: 9,
                  vertical: 7,
                ),
              ),
            ),
          ),
          const SizedBox(height: 8),
          SizedBox(
            height: 360,
            child: _results.isEmpty
                ? const FinanceEmpty(title: '没有匹配的商品')
                : ListView.builder(
                    itemExtent: 44,
                    itemCount: _results.length,
                    itemBuilder: (context, index) {
                      final product = _results[index];
                      return Material(
                        color: Colors.transparent,
                        child: InkWell(
                          onTap: () => Navigator.of(context).pop(product),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10),
                            decoration: const BoxDecoration(
                              border: Border(
                                bottom: BorderSide(
                                  color: AppColors.borderSoft,
                                ),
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
                                        financeText(product['name']),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(fontSize: 11.5),
                                      ),
                                      Text(
                                        financeText(product['barcode']),
                                        style: AppText.number.copyWith(
                                          fontSize: 9,
                                          color: AppColors.faint,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                Text(
                                  formatMoney(financeNum(product['retailPrice'])),
                                  style: AppText.number.copyWith(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Icon(
                                  Icons.chevron_right_rounded,
                                  size: 16,
                                  color: AppColors.faint,
                                ),
                              ],
                            ),
                          ),
                        ),
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}
