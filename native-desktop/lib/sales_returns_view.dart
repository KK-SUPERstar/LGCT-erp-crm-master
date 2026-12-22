import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'theme.dart';

class SalesReturnsView extends StatefulWidget {
  const SalesReturnsView({super.key, required this.controller});

  final AppController controller;

  @override
  State<SalesReturnsView> createState() => _SalesReturnsViewState();
}

class _SalesReturnsViewState extends State<SalesReturnsView> {
  final TextEditingController _search = TextEditingController();
  List<Map<String, dynamic>> _rows = const [];
  bool _loading = true;
  String? _error;
  String _chip = 'all';
  int _page = 1;
  int _size = 10;
  int _count = 0;
  int _requestId = 0;

  @override
  void initState() {
    super.initState();
    _search.addListener(_onSearch);
    _load();
  }

  void _onSearch() {
    if (!mounted) return;
    setState(() => _page = 1);
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final id = ++_requestId;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final json = await widget.controller.api.getJson(
        'salesreturn/list',
        query: {'page': '$_page', 'items': '$_size'},
      );
      if (!mounted || id != _requestId) return;
      final payload = FinanceListPayload.fromJson(
        json,
        page: _page,
        size: _size,
      );
      setState(() {
        _rows = payload.rows;
        _count = payload.count;
        _loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted || id != _requestId) return;
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  List<Map<String, dynamic>> get _filtered {
    var rows = _rows;
    if (_chip == 'pending') {
      rows = rows
          .where((row) => financeText(row['status'], fallback: 'pending') == 'pending')
          .toList();
    } else if (_chip == 'done') {
      rows = rows
          .where(
            (row) => const ['confirmed', 'approved'].contains(
              financeText(row['status'], fallback: ''),
            ),
          )
          .toList();
    }
    final keyword = _search.text.trim();
    if (keyword.isNotEmpty) {
      rows = rows
          .where((row) {
            final client = financeMap(row['client']);
            final haystack =
                '${financeNumberText(row['number'], fallback: '')}'
                '${financeText(client['name'], fallback: '')}';
            return haystack.toLowerCase().contains(keyword.toLowerCase());
          })
          .toList();
    }
    return rows;
  }

  int get _pendingCount => _rows
      .where((row) => financeText(row['status'], fallback: 'pending') == 'pending')
      .length;

  double get _pageAmount => _rows.fold(
    0,
    (sum, row) => sum + financeNum(row['totalAmount']),
  );

  Future<void> _openCreate() async {
    final changed = await showSalesReturnCreateDialog(
      context,
      controller: widget.controller,
    );
    if (!mounted || changed != true) return;
    _snack('退货单已创建，等待财务确认后冲减应收与库存');
    await _load();
  }

  Future<void> _delete(Map<String, dynamic> row) async {
    final number = financeNumberText(row['number']);
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除退货单'),
        content: Text('确认删除退货单 #$number？此操作不可恢复。'),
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
      await widget.controller.api.deleteJson(
        'salesreturn/delete/${row['_id']}',
      );
      if (!mounted) return;
      _snack('退货单已删除');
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
    final totalPages = _count <= 0 ? 1 : (_count / _size).ceil();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: '销售退货单',
          subtitle: '客户退货登记，财务确认后冲减应收与库存',
          count: _count,
          actions: [
            FilledButton.icon(
              onPressed: _openCreate,
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 34),
                padding: const EdgeInsets.symmetric(horizontal: 12),
              ),
              icon: const Icon(Icons.add_rounded, size: 17),
              label: const Text('新建退货单'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '退货金额（本页）',
              value: formatMoney(_pageAmount),
              hint: '当前页退货合计',
              tone: FinanceTone.brand,
              icon: Icons.replay_rounded,
            ),
            FinanceMetricSpec(
              label: '待处理',
              value: '${_pendingCount}',
              hint: _pendingCount > 0 ? '等待财务确认' : '没有待确认单据',
              tone: _pendingCount > 0 ? FinanceTone.warn : FinanceTone.ok,
              icon: Icons.pending_actions_outlined,
            ),
            FinanceMetricSpec(
              label: '全部单据',
              value: '$_count',
              hint: '退货单总数',
              tone: FinanceTone.neutral,
              icon: Icons.receipt_long_outlined,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _toolbar(),
                const Divider(height: 1),
                const FinanceTableHeader(
                  cells: ['单号', '客户', '退货日期', '明细', '退货金额', '原因', '状态', '操作'],
                  flex: [1, 2, 1, 1, 1, 2, 1, 1],
                ),
                const Divider(height: 1),
                Expanded(child: _body()),
                const Divider(height: 1),
                FinancePager(
                  page: _page,
                  totalPages: totalPages,
                  size: _size,
                  onPrev: _page > 1
                      ? () {
                          setState(() => _page--);
                          _load();
                        }
                      : null,
                  onNext: _page < totalPages
                      ? () {
                          setState(() => _page++);
                          _load();
                        }
                      : null,
                  onSize: (size) {
                    setState(() {
                      _size = size;
                      _page = 1;
                    });
                    _load();
                  },
                  left: Text(
                    '本页 ${_filtered.length} 条 · 退货合计 ${formatMoney(_filtered.fold(0, (sum, row) => sum + financeNum(row['totalAmount'])))}',
                    style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _toolbar() {
    return Padding(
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
                contentPadding: EdgeInsets.symmetric(horizontal: 9, vertical: 7),
              ),
            ),
          ),
          const SizedBox(width: 10),
          FinanceChip(
            label: '全部',
            selected: _chip == 'all',
            count: _rows.length,
            onTap: () => setState(() {
              _chip = 'all';
              _page = 1;
            }),
          ),
          const SizedBox(width: 6),
          FinanceChip(
            label: '待处理',
            selected: _chip == 'pending',
            count: _pendingCount,
            onTap: () => setState(() {
              _chip = 'pending';
              _page = 1;
            }),
          ),
          const SizedBox(width: 6),
          FinanceChip(
            label: '已确认',
            selected: _chip == 'done',
            onTap: () => setState(() {
              _chip = 'done';
              _page = 1;
            }),
          ),
          const Spacer(),
          Text(
            '确认后自动冲减应收，已确认单据不可再删除',
            style: TextStyle(fontSize: 9.5, color: AppColors.faint),
          ),
        ],
      ),
    );
  }

  Widget _body() {
    if (_loading && _rows.isEmpty) {
      return const FinanceEmpty(title: '正在加载退货单', loading: true);
    }
    if (_error != null) {
      return FinanceEmpty(
        title: '退货单加载失败',
        description: _error!,
        icon: Icons.cloud_off_outlined,
      );
    }
    final rows = _filtered;
    if (rows.isEmpty) {
      return const FinanceEmpty(
        title: '暂无退货单',
        description: '客户退货时在此登记，确认后自动冲减应收与库存',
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
    final canDelete = status == 'pending';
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
                flex: 1,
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
                  style: const TextStyle(fontSize: 11.5, color: AppColors.ink),
                ),
              ),
              Expanded(
                flex: 1,
                child: Text(
                  financeDay(row['date']),
                  style: AppText.number.copyWith(
                    fontSize: 10.5,
                    color: AppColors.muted,
                  ),
                ),
              ),
              Expanded(
                flex: 1,
                child: Text(
                  '${items.length} 行',
                  style: AppText.number.copyWith(
                    fontSize: 10.5,
                    color: AppColors.muted,
                  ),
                ),
              ),
              Expanded(
                flex: 1,
                child: Text(
                  formatMoney(financeNum(row['totalAmount'])),
                  style: AppText.number.copyWith(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: AppColors.warning,
                  ),
                ),
              ),
              Expanded(
                flex: 2,
                child: Text(
                  financeText(row['reason']),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
                ),
              ),
              Expanded(
                flex: 1,
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: FinancePill(
                    text: switch (status) {
                      'confirmed' => '已确认',
                      'approved' => '已通过',
                      'rejected' => '已拒绝',
                      _ => '待处理',
                    },
                    tone: switch (status) {
                      'confirmed' || 'approved' => FinanceTone.ok,
                      'rejected' => FinanceTone.bad,
                      _ => FinanceTone.warn,
                    },
                  ),
                ),
              ),
              Expanded(
                flex: 1,
                child: Align(
                  alignment: Alignment.centerRight,
                  child: canDelete
                      ? TextButton(
                          onPressed: () => _delete(row),
                          style: TextButton.styleFrom(
                            minimumSize: const Size(0, 30),
                            padding: const EdgeInsets.symmetric(horizontal: 6),
                            foregroundColor: AppColors.danger,
                          ),
                          child: const Text(
                            '删除',
                            style: TextStyle(fontSize: 10.5),
                          ),
                        )
                      : const Text(
                          '—',
                          style: TextStyle(fontSize: 10.5, color: AppColors.faint),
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
        title: '退货单 #${financeNumberText(row['number'])}',
        subtitle:
            '${financeText(financeMap(row['client'])['name'])} · '
            '${financeDay(row['date'])} · ${formatMoney(financeNum(row['totalAmount']))}',
        width: 640,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: FinanceFieldTile(
                    label: '关联销售单',
                    value: '销售单 ${financeNumberText(financeMap(row['sale'])['number'])}',
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: FinanceFieldTile(
                    label: '退货原因',
                    value: financeText(row['reason']),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: FinanceFieldTile(
                    label: '状态',
                    value: switch (financeText(row['status'], fallback: 'pending')) {
                      'confirmed' => '已确认',
                      'approved' => '已通过',
                      'rejected' => '已拒绝',
                      _ => '待处理',
                    },
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            const FinanceTableHeader(
              cells: ['商品', '条码', '数量', '单价', '金额'],
              flex: [3, 3, 1, 1, 1],
            ),
            const Divider(height: 1),
            for (final item in financeRows(row['items']))
              Container(
                height: 42,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: const BoxDecoration(
                  border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
                ),
                child: Row(
                  children: [
                    Expanded(
                      flex: 3,
                      child: Text(
                        financeText(item['name']),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 11),
                      ),
                    ),
                    Expanded(
                      flex: 3,
                      child: Text(
                        financeText(item['barcode']),
                        style: AppText.number.copyWith(
                          fontSize: 10,
                          color: AppColors.muted,
                        ),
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

class _ReturnLine {
  _ReturnLine({
    required this.productId,
    required this.name,
    required this.sold,
    required this.price,
  }) : qty = TextEditingController(text: '1');

  final String productId;
  final String name;
  final double sold;
  final double price;
  final TextEditingController qty;

  double get quantity => double.tryParse(qty.text) ?? 0;

  void dispose() => qty.dispose();
}

Future<bool?> showSalesReturnCreateDialog(
  BuildContext context, {
  required AppController controller,
}) {
  return showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (context) => _SalesReturnCreateDialog(controller: controller),
  );
}

class _SalesReturnCreateDialog extends StatefulWidget {
  const _SalesReturnCreateDialog({required this.controller});

  final AppController controller;

  @override
  State<_SalesReturnCreateDialog> createState() =>
      _SalesReturnCreateDialogState();
}

class _SalesReturnCreateDialogState extends State<_SalesReturnCreateDialog> {
  List<Map<String, dynamic>> _clients = const [];
  List<Map<String, dynamic>> _sales = const [];
  List<_ReturnLine> _lines = const [];
  String _clientId = '';
  String _saleId = '';
  String? _error;
  bool _loading = true;
  bool _loadingSales = false;
  bool _saving = false;
  final TextEditingController _reason = TextEditingController();

  @override
  void initState() {
    super.initState();
    _loadClients();
  }

  @override
  void dispose() {
    _reason.dispose();
    for (final line in _lines) {
      line.dispose();
    }
    super.dispose();
  }

  Future<void> _loadClients() async {
    try {
      final json = await widget.controller.api.getJson('client/listAll');
      if (!mounted) return;
      setState(() {
        _clients = financeRows(json['result']);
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

  Future<void> _selectClient(String clientId) async {
    setState(() {
      _clientId = clientId;
      _saleId = '';
      _sales = const [];
      _loadingSales = true;
      _clearLines();
    });
    try {
      final json = await widget.controller.api.getJson(
        'sale/list',
        query: {'client': clientId, 'items': '100'},
      );
      if (!mounted || _clientId != clientId) return;
      setState(() {
        _sales = financeRows(json['result'])
            .where((sale) => fleetStatus(sale) != 'cancelled')
            .toList();
        _loadingSales = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _loadingSales = false;
        _error = e.message;
      });
    }
  }

  String fleetStatus(Map<String, dynamic> row) =>
      financeText(row['status'], fallback: 'confirmed');

  void _clearLines() {
    for (final line in _lines) {
      line.dispose();
    }
    _lines = const [];
  }

  void _selectSale(String saleId) {
    final sale = _sales.firstWhere(
      (row) => financeText(row['_id']) == saleId,
      orElse: () => const <String, dynamic>{},
    );
    _clearLines();
    final items = financeRows(sale['items'])
        .where((item) => financeText(item['product'], fallback: '').isNotEmpty)
        .toList();
    setState(() {
      _saleId = saleId;
      _lines = items.isEmpty
          ? [
              _ReturnLine(
                productId: '',
                name: '',
                sold: 0,
                price: 0,
              ),
            ]
          : items
              .map(
                (item) => _ReturnLine(
                  productId: financeText(item['product']),
                  name: financeText(item['name'], fallback: '商品'),
                  sold: financeNum(item['quantity']),
                  price: financeNum(item['price']),
                ),
              )
              .toList();
    });
  }

  double get _total =>
      _lines.fold(0, (sum, line) => sum + line.quantity * line.price);

  Future<void> _submit() async {
    if (_clientId.isEmpty) {
      setState(() => _error = '请选择客户');
      return;
    }
    if (_saleId.isEmpty) {
      setState(() => _error = '请选择原销售单');
      return;
    }
    final items = _lines
        .where((line) => line.productId.isNotEmpty && line.quantity > 0)
        .map(
          (line) => {
            'product': line.productId,
            'quantity': line.quantity,
            'price': line.price,
          },
        )
        .toList();
    if (items.isEmpty) {
      setState(() => _error = '请至少添加一条退货明细');
      return;
    }
    for (final line in _lines) {
      if (line.productId.isNotEmpty && line.sold > 0 && line.quantity > line.sold) {
        setState(() => _error = '「${line.name}」原单购买 ${formatQty(line.sold)} 件，退货数量不能超过');
        return;
      }
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.controller.api.postJson(
        'salesreturn/create',
        body: {
          'client': _clientId,
          'sale': _saleId,
          'items': items,
          'reason': _reason.text.trim(),
          'date': DateTime.now().toUtc().toIso8601String(),
        },
      );
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          _error = e.message;
          _saving = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return FinanceDialogShell(
      title: '新建退货单',
      subtitle: '选择客户与原销售单，按明细登记退货数量',
      width: 720,
      footer: Row(
        children: [
          Text(
            '合计 ${formatMoney(_total)}',
            style: const TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
            ),
          ),
          const Spacer(),
          OutlinedButton(
            onPressed: _saving ? null : () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          const SizedBox(width: 8),
          FilledButton.icon(
            onPressed: _saving || _loading ? null : _submit,
            icon: _saving
                ? const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.check_rounded, size: 17),
            label: Text(_saving ? '提交中…' : '创建退货单'),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_loading)
            const Padding(
              padding: EdgeInsets.only(bottom: 12),
              child: LinearProgressIndicator(minHeight: 2),
            ),
          Row(
            children: [
              Expanded(
                child: _dropdown(
                  label: '客户',
                  value: _clientId,
                  items: [
                    for (final client in _clients)
                      (
                        financeText(client['_id']),
                        financeText(client['name']),
                      ),
                  ],
                  onChanged: _selectClient,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _dropdown(
                  label: '原销售单',
                  value: _saleId,
                  hint: _loadingSales ? '正在加载销售单' : '选择销售单',
                  items: [
                    for (final sale in _sales)
                      (
                        financeText(sale['_id']),
                        '#${financeNumberText(sale['number'])} · ${formatMoney(financeNum(sale['totalAmount']))}',
                      ),
                  ],
                  onChanged: _selectSale,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (_loadingSales)
            const LinearProgressIndicator(minHeight: 2)
          else if (_saleId.isNotEmpty) ...[
            const FinanceTableHeader(
              cells: ['商品', '原单数量', '本次退货', '单价', '小计'],
              flex: [4, 1, 1, 1, 1],
            ),
            const Divider(height: 1),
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
                        line.name.isEmpty ? '—' : line.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 11.5),
                      ),
                    ),
                    Expanded(
                      flex: 1,
                      child: Text(
                        formatQty(line.sold),
                        style: AppText.number.copyWith(
                          fontSize: 10.5,
                          color: AppColors.muted,
                        ),
                      ),
                    ),
                    Expanded(
                      flex: 1,
                      child: SizedBox(
                        height: 30,
                        child: TextField(
                          controller: line.qty,
                          keyboardType: const TextInputType.numberWithOptions(
                            decimal: true,
                          ),
                          style: const TextStyle(fontSize: 11),
                          onChanged: (_) => setState(() {}),
                          decoration: const InputDecoration(
                            contentPadding: EdgeInsets.symmetric(
                              horizontal: 7,
                              vertical: 4,
                            ),
                          ),
                        ),
                      ),
                    ),
                    Expanded(
                      flex: 1,
                      child: Text(
                        formatMoney(line.price),
                        style: AppText.number.copyWith(fontSize: 10.5),
                      ),
                    ),
                    Expanded(
                      flex: 1,
                      child: Text(
                        formatMoney(line.quantity * line.price),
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
          const SizedBox(height: 12),
          TextField(
            controller: _reason,
            minLines: 2,
            maxLines: 3,
            style: const TextStyle(fontSize: 12),
            decoration: const InputDecoration(
              labelText: '退货原因',
              hintText: '如：包装破损、客户取消订单',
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

  Widget _dropdown({
    required String label,
    required String value,
    required List<(String, String)> items,
    required ValueChanged<String> onChanged,
    String? hint,
  }) {
    final effective = items.any((item) => item.$1 == value) ? value : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
        ),
        const SizedBox(height: 4),
        Container(
          height: 36,
          padding: const EdgeInsets.symmetric(horizontal: 9),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: AppColors.border),
          ),
          child: DropdownButtonHideUnderline(
            child: DropdownButton<String>(
              value: effective,
              isExpanded: true,
              hint: Text(
                hint ?? '请选择',
                style: const TextStyle(fontSize: 11.5, color: AppColors.faint),
              ),
              style: const TextStyle(fontSize: 11.5, color: AppColors.ink),
              items: [
                for (final item in items)
                  DropdownMenuItem(
                    value: item.$1,
                    child: Text(
                      item.$2,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
              ],
              onChanged: (next) {
                if (next != null) onChanged(next);
              },
            ),
          ),
        ),
      ],
    );
  }
}
