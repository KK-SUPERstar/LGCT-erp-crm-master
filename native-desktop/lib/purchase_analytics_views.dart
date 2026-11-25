import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'purchase_create_dialog.dart';
import 'theme.dart';

class PurchaseReplenishView extends StatefulWidget {
  const PurchaseReplenishView({super.key, required this.controller});

  final AppController controller;

  @override
  State<PurchaseReplenishView> createState() => _PurchaseReplenishViewState();
}

class _PurchaseReplenishViewState extends State<PurchaseReplenishView> {
  List<Map<String, dynamic>> _rows = const [];
  bool _loading = true;
  String? _error;

  double get _gapTotal => _rows.fold(
    0,
    (sum, row) => sum + (financeNum(row['minStock']) - financeNum(row['stock'])).clamp(0, double.infinity),
  );

  double get _costTotal => _rows.fold(
    0,
    (sum, row) =>
        sum +
        (financeNum(row['minStock']) - financeNum(row['stock'])).clamp(0, double.infinity) *
            financeNum(row['costPrice']),
  );

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final json = await widget.controller.api.getJson(
        'purchase/replenish',
        query: {'days': '30'},
      );
      if (!mounted) return;
      final result = json['result'];
      setState(() {
        _rows = result is List
            ? result.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList()
            : const [];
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
    await showPurchaseCreateDialog(context, controller: widget.controller);
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: '智能补货',
          subtitle: '仅统计已设置安全库存且库存不高于安全线的商品，近 30 天销量取自销售明细',
          count: _rows.length,
          actions: [
            OutlinedButton.icon(
              onPressed: _load,
              icon: const Icon(Icons.refresh_rounded, size: 16),
              label: const Text('刷新'),
            ),
            const SizedBox(width: 8),
            FilledButton.icon(
              onPressed: _openCreate,
              icon: const Icon(Icons.add_rounded, size: 17),
              label: const Text('生成采购单'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '待补货规格',
              value: '${_rows.length}',
              hint: '当前库存 ≤ 安全库存',
              tone: FinanceTone.warn,
              icon: Icons.inventory_2_outlined,
            ),
            FinanceMetricSpec(
              label: '建议补货总量',
              value: formatQty(_gapTotal),
              hint: '按安全库存缺口',
              tone: FinanceTone.brand,
              icon: Icons.add_box_outlined,
            ),
            FinanceMetricSpec(
              label: '预计采购成本',
              value: formatMoney(_costTotal),
              hint: '按商品成本价估算',
              tone: FinanceTone.ok,
              icon: Icons.payments_outlined,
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
                  cells: ['商品', '当前库存', '安全库存', '近 30 天销量', '建议补货', '预计成本', '供应商', '操作'],
                  flex: [26, 11, 11, 13, 11, 13, 12, 8],
                ),
                const Divider(height: 1),
                Expanded(
                  child: _loading
                      ? const FinanceEmpty(title: '正在计算补货建议', loading: true)
                      : _rows.isEmpty
                      ? const FinanceEmpty(
                          title: '库存健康',
                          description: '当前没有低于安全库存的商品，无需补货',
                          icon: Icons.check_circle_outline_rounded,
                        )
                      : ListView.builder(
                          itemExtent: 54,
                          itemCount: _rows.length,
                          itemBuilder: (context, index) {
                            final row = _rows[index];
                            final gap =
                                (financeNum(row['minStock']) - financeNum(row['stock'])).clamp(0, double.infinity);
                            final cost = gap * financeNum(row['costPrice']);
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
                                    flex: 26,
                                    child: Column(
                                      mainAxisAlignment: MainAxisAlignment.center,
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          financeText(row['name'], fallback: '—'),
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            fontSize: 11.5,
                                            fontWeight: FontWeight.w600,
                                            color: AppColors.ink,
                                          ),
                                        ),
                                        Text(
                                          financeText(row['barcode'], fallback: '—'),
                                          style: const TextStyle(fontSize: 9, color: AppColors.faint),
                                        ),
                                      ],
                                    ),
                                  ),
                                  _numCell(formatQty(financeNum(row['stock'])), 11, color: AppColors.danger),
                                  _numCell(formatQty(financeNum(row['minStock'])), 11),
                                  _numCell(formatQty(financeNum(row['soldLastDays'])), 13, color: AppColors.muted),
                                  _numCell(formatQty(gap), 11, strong: true),
                                  _numCell(formatMoney(cost), 13, color: AppColors.ink2),
                                  Expanded(
                                    flex: 12,
                                    child: Text(
                                      financeText(row['supplierName'], fallback: '—'),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(fontSize: 10, color: AppColors.muted),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 8,
                                    child: TextButton(
                                      onPressed: _openCreate,
                                      style: TextButton.styleFrom(
                                        minimumSize: const Size(0, 28),
                                        padding: EdgeInsets.zero,
                                      ),
                                      child: const Text('去下单', style: TextStyle(fontSize: 10.5)),
                                    ),
                                  ),
                                ],
                              ),
                            );
                          },
                        ),
                ),
                Container(
                  height: 34,
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  alignment: Alignment.centerLeft,
                  child: Text(
                    _error ?? '按缺口从大到小排列；去下单一键打开采购入库单表单',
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

  Widget _numCell(String text, int flex, {Color? color, bool strong = false}) {
    return Expanded(
      flex: flex,
      child: Text(
        text,
        style: TextStyle(
          fontSize: strong ? 11.5 : 10.5,
          fontWeight: strong ? FontWeight.w700 : FontWeight.w500,
          color: color ?? AppColors.ink2,
        ),
      ),
    );
  }
}

class PurchaseStatsView extends StatefulWidget {
  const PurchaseStatsView({super.key, required this.controller});

  final AppController controller;

  @override
  State<PurchaseStatsView> createState() => _PurchaseStatsViewState();
}

class _PurchaseStatsViewState extends State<PurchaseStatsView> {
  Map<String, dynamic> _data = const {};
  List<Map<String, dynamic>> _purchases = const [];
  bool _loading = true;
  String? _error;

  int get _count =>
      (_data['count'] as num?)?.toInt() ??
      (_data['totalCount'] as num?)?.toInt() ??
      _purchases.length;

  double get _total =>
      financeNum(_data['totalAmount'] ?? _data['total']);

  double get _receivedTotal => financeNum(_data['receivedTotal']);

  Map<String, double> get _bySupplier {
    final map = <String, double>{};
    for (final row in _purchases) {
      final supplier = financeMap(row['supplier']);
      final name = financeText(
        row['supplierName'] ?? supplier['name'],
        fallback: '未指定供应商',
      );
      map[name] = (map[name] ?? 0) + financeNum(row['totalAmount']);
    }
    final entries = map.entries.toList()
      ..sort((a, b) => b.value.compareTo(a.value));
    return Map.fromEntries(entries.take(8));
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final json = await widget.controller.api.getJson('purchase/analytics');
      if (!mounted) return;
      final data = financeMap(json['result']);
      final raw = data['purchases'] ?? data['list'] ?? data['orders'] ?? data['items'];
      setState(() {
        _data = data;
        _purchases = raw is List
            ? raw.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList()
            : const [];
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

  @override
  Widget build(BuildContext context) {
    final distribution = _bySupplier;
    final maxAmount = distribution.values.isEmpty
        ? 1.0
        : distribution.values.reduce((a, b) => a > b ? a : b);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: '采购统计',
          subtitle: '按供应商与单据汇总采购金额，不含已作废单据',
          count: _count,
          actions: [
            OutlinedButton.icon(
              onPressed: _load,
              icon: const Icon(Icons.refresh_rounded, size: 16),
              label: const Text('刷新统计'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '采购总金额',
              value: formatMoney(_total),
              hint: '不含已作废单据',
              tone: FinanceTone.brand,
              icon: Icons.account_balance_wallet_outlined,
            ),
            FinanceMetricSpec(
              label: '采购单据数',
              value: '$_count',
              hint: '有效采购单',
              tone: FinanceTone.ok,
              icon: Icons.receipt_long_outlined,
            ),
            FinanceMetricSpec(
              label: '平均单值',
              value: formatMoney(_count > 0 ? _total / _count : 0),
              hint: '总额 / 单据数',
              tone: FinanceTone.warn,
              icon: Icons.analytics_outlined,
            ),
            FinanceMetricSpec(
              label: '已入库金额',
              value: formatMoney(_receivedTotal),
              hint: '已完成收货的采购额',
              tone: FinanceTone.neutral,
              icon: Icons.inventory_outlined,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: _loading
              ? const FinanceEmpty(title: '正在汇总采购统计', loading: true)
              : Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    SizedBox(
                      width: 300,
                      child: FinancePane(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Container(
                              height: 44,
                              padding: const EdgeInsets.symmetric(horizontal: 12),
                              alignment: Alignment.centerLeft,
                              decoration: const BoxDecoration(
                                border: Border(bottom: BorderSide(color: AppColors.border)),
                              ),
                              child: const Text(
                                '供应商占比',
                                style: AppText.sectionTitle,
                              ),
                            ),
                            const Padding(
                              padding: EdgeInsets.fromLTRB(12, 8, 12, 2),
                              child: Text(
                                '按采购金额 Top 8',
                                style: TextStyle(fontSize: 9.5, color: AppColors.faint),
                              ),
                            ),
                            Expanded(
                              child: distribution.isEmpty
                                  ? const FinanceEmpty(title: '暂无供应商数据')
                                  : ListView(
                                      padding: const EdgeInsets.fromLTRB(12, 6, 12, 10),
                                      children: [
                                        for (final entry in distribution.entries)
                                          _SupplierBar(
                                            name: entry.key,
                                            amount: entry.value,
                                            max: maxAmount,
                                          ),
                                      ],
                                    ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: FinancePane(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            const FinanceTableHeader(
                              cells: ['供应商', '日期', '单号', '状态', '金额'],
                              flex: [26, 14, 12, 12, 16],
                            ),
                            const Divider(height: 1),
                            Expanded(
                              child: _purchases.isEmpty
                                  ? FinanceEmpty(
                                      title: '暂无采购单据',
                                      description: _error ?? '',
                                    )
                                  : ListView.builder(
                                      itemExtent: 50,
                                      itemCount: _purchases.length,
                                      itemBuilder: (context, index) {
                                        final row = _purchases[index];
                                        final supplier = financeMap(row['supplier']);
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
                                                flex: 26,
                                                child: Text(
                                                  financeText(row['supplierName'] ?? supplier['name'], fallback: '—'),
                                                  maxLines: 1,
                                                  overflow: TextOverflow.ellipsis,
                                                  style: const TextStyle(fontSize: 10.5, color: AppColors.ink2),
                                                ),
                                              ),
                                              Expanded(
                                                flex: 14,
                                                child: Text(
                                                  financeDay(row['date']),
                                                  style: const TextStyle(fontSize: 9.5, color: AppColors.faint),
                                                ),
                                              ),
                                              Expanded(
                                                flex: 12,
                                                child: Text(
                                                  financeText(row['number']).isEmpty
                                                      ? '—'
                                                      : '#${financeNumberText(row['number'])}',
                                                  style: const TextStyle(fontSize: 10, color: AppColors.muted),
                                                ),
                                              ),
                                              Expanded(
                                                flex: 12,
                                                child: Text(
                                                  _statusLabel(row),
                                                  style: TextStyle(
                                                    fontSize: 9,
                                                    color: _statusColor(row),
                                                    fontWeight: FontWeight.w600,
                                                  ),
                                                ),
                                              ),
                                              Expanded(
                                                flex: 16,
                                                child: Text(
                                                  formatMoney(financeNum(row['totalAmount'])),
                                                  style: const TextStyle(
                                                    fontSize: 11,
                                                    fontWeight: FontWeight.w600,
                                                    color: AppColors.ink,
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
                    ),
                  ],
                ),
        ),
      ],
    );
  }

  String _statusLabel(Map<String, dynamic> row) {
    final status = financeText(row['status']);
    if (status == 'received') return '已入库';
    if (status == 'cancelled') return '已作废';
    return status == 'pending' ? '待处理' : status;
  }

  Color _statusColor(Map<String, dynamic> row) {
    final status = financeText(row['status']);
    if (status == 'received') return AppColors.success;
    if (status == 'cancelled') return AppColors.danger;
    return AppColors.warning;
  }
}

class _SupplierBar extends StatelessWidget {
  const _SupplierBar({required this.name, required this.amount, required this.max});

  final String name;
  final double amount;
  final double max;

  @override
  Widget build(BuildContext context) {
    final ratio = max <= 0 ? 0.0 : (amount / max).clamp(0.0, 1.0);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 10.5, color: AppColors.ink2),
                ),
              ),
              Text(
                formatMoney(amount),
                style: const TextStyle(fontSize: 9.5, color: AppColors.muted),
              ),
            ],
          ),
          const SizedBox(height: 4),
          ClipRRect(
            borderRadius: BorderRadius.circular(3),
            child: LinearProgressIndicator(
              value: ratio,
              minHeight: 5,
              color: AppColors.brand,
              backgroundColor: AppColors.brandSoft,
            ),
          ),
        ],
      ),
    );
  }
}

class PurchaseDetailView extends StatefulWidget {
  const PurchaseDetailView({super.key, required this.controller});

  final AppController controller;

  @override
  State<PurchaseDetailView> createState() => _PurchaseDetailViewState();
}

class _PurchaseDetailViewState extends State<PurchaseDetailView> {
  List<Map<String, dynamic>> _suppliers = const [];
  List<Map<String, dynamic>> _rows = const [];
  String _supplierId = '';
  bool _loading = true;
  String? _error;

  double get _amount => _rows.fold(
    0,
    (sum, row) => sum + financeNum(row['quantity']) * financeNum(row['costPrice']),
  );

  double get _quantity =>
      _rows.fold(0, (sum, row) => sum + financeNum(row['quantity']));

  String get _lastDate {
    String value = '';
    for (final row in _rows) {
      final date = financeDay(row['date']);
      if (value.isEmpty || date.compareTo(value) > 0) value = date;
    }
    return value.isEmpty ? '—' : value;
  }

  @override
  void initState() {
    super.initState();
    _loadSuppliers();
  }

  Future<void> _loadSuppliers() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final json = await widget.controller.api.getJson('supplier/listAll');
      final result = json['result'];
      final suppliers = result is List
          ? result.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList()
          : <Map<String, dynamic>>[];
      if (!mounted) return;
      setState(() {
        _suppliers = suppliers;
        _loading = false;
      });
      if (suppliers.isNotEmpty) {
        await _loadDetail(financeText(suppliers.first['_id']));
      }
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.message;
      });
    }
  }

  Future<void> _loadDetail(String supplierId) async {
    setState(() {
      _supplierId = supplierId;
      _loading = true;
      _error = null;
    });
    try {
      final json = await widget.controller.api.getJson(
        'purchase/detail',
        query: {'supplier': supplierId},
      );
      if (!mounted) return;
      final result = json['result'];
      setState(() {
        _rows = result is List
            ? result.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList()
            : const [];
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

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: '采购明细查询',
          subtitle: '按供应商查看历史采购行，用于比价、对账与成本复盘',
          count: _rows.length,
          actions: [
            SizedBox(
              width: 240,
              height: 34,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 9),
                decoration: BoxDecoration(
                  color: AppColors.surface,
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(color: AppColors.border),
                ),
                child: DropdownButtonHideUnderline(
                  child: DropdownButton<String>(
                    value: _supplierId.isEmpty ? null : _supplierId,
                    isExpanded: true,
                    isDense: true,
                    hint: const Text('选择供应商', style: TextStyle(fontSize: 11)),
                    style: const TextStyle(fontSize: 11, color: AppColors.ink2),
                    items: [
                      for (final supplier in _suppliers)
                        DropdownMenuItem(
                          value: financeText(supplier['_id']),
                          child: Text(
                            financeText(supplier['name'], fallback: '未命名'),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                    ],
                    onChanged: (value) {
                      if (value != null) _loadDetail(value);
                    },
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '采购金额合计',
              value: formatMoney(_amount),
              hint: '当前供应商',
              tone: FinanceTone.brand,
              icon: Icons.account_balance_wallet_outlined,
            ),
            FinanceMetricSpec(
              label: '采购数量合计',
              value: formatQty(_quantity),
              hint: '全部采购行',
              tone: FinanceTone.ok,
              icon: Icons.numbers_rounded,
            ),
            FinanceMetricSpec(
              label: '明细行数',
              value: '${_rows.length}',
              hint: '最近采购 $_lastDate',
              tone: FinanceTone.warn,
              icon: Icons.list_alt_outlined,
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
                  cells: ['采购单', '日期', '商品', '数量', '进价', '金额'],
                  flex: [12, 12, 32, 10, 12, 15],
                ),
                const Divider(height: 1),
                Expanded(
                  child: _loading
                      ? const FinanceEmpty(title: '正在加载采购明细', loading: true)
                      : _supplierId.isEmpty
                      ? const FinanceEmpty(
                          title: '先选择供应商',
                          description: '选定后按单号列出该供应商的全部采购明细',
                        )
                      : _rows.isEmpty
                      ? FinanceEmpty(
                          title: '该供应商暂无采购记录',
                          description: _error ?? '换个供应商，或先去新增采购入库单',
                        )
                      : ListView.builder(
                          itemExtent: 52,
                          itemCount: _rows.length,
                          itemBuilder: (context, index) {
                            final row = _rows[index];
                            final purchase = financeMap(row['purchase']);
                            final product = financeMap(row['product']);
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
                                      '#${financeNumberText(purchase['number'] ?? row['number'])}',
                                      style: const TextStyle(fontSize: 10.5, color: AppColors.ink),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 12,
                                    child: Text(
                                      financeDay(row['date']),
                                      style: const TextStyle(fontSize: 9.5, color: AppColors.faint),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 32,
                                    child: Column(
                                      mainAxisAlignment: MainAxisAlignment.center,
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          financeText(product['name'], fallback: financeText(row['productName'], fallback: '—')),
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(fontSize: 11, color: AppColors.ink),
                                        ),
                                        Text(
                                          financeText(row['barcode']),
                                          style: const TextStyle(fontSize: 8.5, color: AppColors.faint),
                                        ),
                                      ],
                                    ),
                                  ),
                                  Expanded(
                                    flex: 10,
                                    child: Text(
                                      formatQty(financeNum(row['quantity'])),
                                      style: const TextStyle(fontSize: 10.5, color: AppColors.ink2),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 12,
                                    child: Text(
                                      formatMoney(financeNum(row['costPrice'])),
                                      style: const TextStyle(fontSize: 10, color: AppColors.muted),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 15,
                                    child: Text(
                                      formatMoney(financeNum(row['quantity']) * financeNum(row['costPrice'])),
                                      style: const TextStyle(
                                        fontSize: 11,
                                        fontWeight: FontWeight.w600,
                                        color: AppColors.ink,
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
        ),
      ],
    );
  }
}
