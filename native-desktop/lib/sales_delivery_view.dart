import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'theme.dart';

class SalesDeliveryView extends StatefulWidget {
  const SalesDeliveryView({
    super.key,
    required this.controller,
    this.title = '销售出库',
    this.subtitle = '财务审核通过后核对库存并确认发货，不重复扣减',
  });

  final AppController controller;
  final String title;
  final String subtitle;

  @override
  State<SalesDeliveryView> createState() => _SalesDeliveryViewState();
}

class _SalesDeliveryViewState extends State<SalesDeliveryView> {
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
      final json = await widget.controller.api.getJson('sale/deliveryList');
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

  List<Map<String, dynamic>> get _filtered {
    var rows = _rows;
    if (_chip == 'todo') {
      rows = rows
          .where((row) => financeText(row['deliveryStatus']) != 'confirmed')
          .toList();
    } else if (_chip == 'done') {
      rows = rows
          .where((row) => financeText(row['deliveryStatus']) == 'confirmed')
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

  int get _todoCount => _rows
      .where((row) => financeText(row['deliveryStatus']) != 'confirmed')
      .length;

  double get _amount => _rows.fold(
    0,
    (sum, row) => sum + financeNum(row['totalAmount']),
  );

  int get _blockedCount => _rows
      .where(
        (row) =>
            financeText(row['priceAuditStatus'], fallback: 'pending') !=
                'approved' &&
            financeText(row['deliveryStatus']) != 'confirmed',
      )
      .length;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: widget.title,
          subtitle: widget.subtitle,
          count: null,
        ),
        const SizedBox(height: 8),
        Container(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
          decoration: BoxDecoration(
            color: AppColors.warningSoft,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: const Color(0xFFF3DEB3)),
          ),
          child: const Text(
            '口径说明：销售单开单时已扣减库存并生成出库流水（预占式），确认出库只标记发货状态与发货人。仓储核对数量时请以「账面库存 + 本单预占」为准。',
            style: TextStyle(fontSize: 10.5, color: AppColors.ink2, height: 1.5),
          ),
        ),
        const SizedBox(height: 10),
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '待出库',
              value: '$_todoCount',
              hint: _todoCount > 0 ? '等待仓储确认' : '没有待出库单据',
              tone: _todoCount > 0 ? FinanceTone.warn : FinanceTone.ok,
              icon: Icons.local_shipping_outlined,
            ),
            FinanceMetricSpec(
              label: '出库单据金额',
              value: formatMoney(_amount),
              hint: '含已出库与待出库',
              tone: FinanceTone.brand,
              icon: Icons.payments_outlined,
            ),
            FinanceMetricSpec(
              label: '财务未通过',
              value: '$_blockedCount',
              hint: _blockedCount > 0 ? '需财务先审价' : '全部可出库',
              tone: _blockedCount > 0 ? FinanceTone.bad : FinanceTone.ok,
              icon: Icons.fact_check_outlined,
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
                        label: '待出库',
                        selected: _chip == 'todo',
                        count: _todoCount,
                        onTap: () => setState(() => _chip = 'todo'),
                      ),
                      const SizedBox(width: 6),
                      FinanceChip(
                        label: '已出库',
                        selected: _chip == 'done',
                        onTap: () => setState(() => _chip = 'done'),
                      ),
                      const Spacer(),
                      Text(
                        '共 ${_rows.length} 张销售单',
                        style: const TextStyle(
                          fontSize: 10,
                          color: AppColors.faint,
                        ),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1),
                const FinanceTableHeader(
                  cells: ['单号', '客户', '下单时间', '金额', '财务审核', '出库', '进度', '操作'],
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
      return const FinanceEmpty(title: '正在加载出库单', loading: true);
    }
    if (_error != null) {
      return FinanceEmpty(
        title: '出库单加载失败',
        description: _error!,
        icon: Icons.cloud_off_outlined,
      );
    }
    final rows = _filtered;
    if (rows.isEmpty) {
      return const FinanceEmpty(
        title: '没有需要出库的单据',
        description: '新销售单通过财务审核后会出现在这里',
      );
    }
    return Scrollbar(
      child: ListView.builder(
        itemExtent: 56,
        itemCount: rows.length,
        itemBuilder: (context, index) => _row(rows[index]),
      ),
    );
  }

  Widget _row(Map<String, dynamic> row) {
    final client = financeMap(row['client']);
    final delivered = financeText(row['deliveryStatus']) == 'confirmed';
    final auditApproved =
        financeText(row['priceAuditStatus'], fallback: 'pending') == 'approved';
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
                  formatMoney(financeNum(row['totalAmount'])),
                  style: AppText.number.copyWith(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              Expanded(
                flex: 1,
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: FinancePill(
                    text: auditApproved ? '已通过' : '未通过',
                    tone: auditApproved ? FinanceTone.ok : FinanceTone.bad,
                  ),
                ),
              ),
              Expanded(
                flex: 1,
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: FinancePill(
                    text: delivered ? '已出库' : '待出库',
                    tone: delivered ? FinanceTone.ok : FinanceTone.warn,
                  ),
                ),
              ),
              Expanded(
                flex: 2,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: LinearProgressIndicator(
                    value: delivered ? 1 : 0,
                    minHeight: 5,
                    backgroundColor: AppColors.surfaceAlt,
                    color: delivered ? AppColors.success : AppColors.warning,
                  ),
                ),
              ),
              Expanded(
                flex: 1,
                child: Align(
                  alignment: Alignment.centerRight,
                  child: TextButton(
                    onPressed: () => _openDetail(row),
                    style: TextButton.styleFrom(
                      minimumSize: const Size(0, 30),
                      padding: const EdgeInsets.symmetric(horizontal: 5),
                      foregroundColor: delivered
                          ? AppColors.muted
                          : AppColors.brand,
                    ),
                    child: Text(
                      delivered ? '查看' : '审查出库',
                      style: const TextStyle(fontSize: 10.5),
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
    final confirmed = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => _DeliveryDetailDialog(
        controller: widget.controller,
        saleId: financeText(row['_id']),
        fallback: row,
      ),
    );
    if (confirmed == true) await _load();
  }
}

class _DeliveryDetailDialog extends StatefulWidget {
  const _DeliveryDetailDialog({
    required this.controller,
    required this.saleId,
    required this.fallback,
  });

  final AppController controller;
  final String saleId;
  final Map<String, dynamic> fallback;

  @override
  State<_DeliveryDetailDialog> createState() => _DeliveryDetailDialogState();
}

class _DeliveryDetailDialogState extends State<_DeliveryDetailDialog> {
  Map<String, dynamic> _detail = const {};
  bool _loading = true;
  bool _confirming = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final json = await widget.controller.api.getJson(
        'sale/deliveryDetail/${widget.saleId}',
      );
      if (!mounted) return;
      setState(() {
        _detail = financeMap(json['result']);
        _loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _detail = widget.fallback;
        _error = e.message;
        _loading = false;
      });
    }
  }

  Future<void> _confirm() async {
    final approved =
        financeText(_detail['priceAuditStatus'], fallback: 'pending') ==
        'approved';
    if (!approved) {
      setState(() => _error = '财务价格审核未通过，暂不能确认出库');
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('确认出库'),
        content: Text(
          '确认销售单 #${financeNumberText(_detail['number'])} 已发货？\n\n'
          '开单时库存已扣减，本次只更新发货状态与发货人，不重复扣库存。',
          style: const TextStyle(height: 1.6),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('确认出库'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() {
      _confirming = true;
      _error = null;
    });
    try {
      await widget.controller.api.patchJson(
        'sale/delivery/${widget.saleId}',
      );
      if (!mounted) return;
      Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _confirming = false;
        _error = e.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final client = financeMap(_detail['client']);
    final items = financeRows(_detail['detailItems']).isEmpty
        ? financeRows(_detail['items'])
        : financeRows(_detail['detailItems']);
    final delivered = financeText(_detail['deliveryStatus']) == 'confirmed';
    final approved =
        financeText(_detail['priceAuditStatus'], fallback: 'pending') ==
        'approved';
    final totalQty = items.fold(0.0, (sum, item) => sum + financeNum(item['quantity']));
    return FinanceDialogShell(
      title: '出库审查 #${financeNumberText(_detail['number'])}',
      subtitle: '核对商品明细、库存与财务审核后确认出库',
      width: 880,
      footer: Row(
        children: [
          if (_error != null)
            Expanded(
              child: Text(
                _error!,
                style: const TextStyle(fontSize: 10.5, color: AppColors.danger),
              ),
            )
          else
            Expanded(
              child: Text(
                delivered
                    ? '该单已出库，以下为只读核对结果'
                    : approved
                    ? '财务审核已通过，可确认出库'
                    : '财务审核未通过，暂不能出库',
                style: TextStyle(
                  fontSize: 10.5,
                  color: approved ? AppColors.success : AppColors.warning,
                ),
              ),
            ),
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('关闭'),
          ),
          const SizedBox(width: 8),
          if (!delivered)
            FilledButton.icon(
              onPressed: _confirming || !approved || _loading ? null : _confirm,
              icon: _confirming
                  ? const SizedBox(
                      width: 14,
                      height: 14,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.local_shipping_outlined, size: 17),
              label: Text(_confirming ? '出库中…' : '确认出库'),
            ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_loading) const LinearProgressIndicator(minHeight: 2),
          const SizedBox(height: 2),
          Row(
            children: [
              Expanded(
                child: FinanceFieldTile(
                  label: '客户',
                  value: financeText(client['name'], fallback: '—'),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FinanceFieldTile(
                  label: '单据金额',
                  value: formatMoney(financeNum(_detail['totalAmount'])),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FinanceFieldTile(
                  label: '财务审核',
                  value: approved ? '已通过' : '未通过',
                  valueColor: approved ? AppColors.success : AppColors.danger,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FinanceFieldTile(
                  label: '出库状态',
                  value: delivered ? '已出库' : '待出库',
                  valueColor: delivered ? AppColors.success : AppColors.warning,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Text(
            '${items.length} 条明细 · 共 ${formatQty(totalQty)} 件 · 可用库存 = 账面库存 + 本单预占',
            style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
          ),
          const SizedBox(height: 8),
          const FinanceTableHeader(
            cells: ['商品', '单位', '出库数量', '可用库存', '单价', '小计', '核对'],
            flex: [4, 1, 1, 2, 1, 1, 1],
          ),
          const Divider(height: 1),
          for (final item in items)
            Container(
              height: 50,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              decoration: BoxDecoration(
                color: financeText(item['enough'], fallback: 'true') == 'false'
                    ? AppColors.dangerSoft.withValues(alpha: 0.32)
                    : Colors.transparent,
                border: const Border(
                  bottom: BorderSide(color: AppColors.borderSoft),
                ),
              ),
              child: Row(
                children: [
                  Expanded(
                    flex: 4,
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          financeText(
                            item['productName'],
                            fallback: financeText(item['name']),
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 11.5),
                        ),
                        if (financeText(item['barcode'], fallback: '').isNotEmpty)
                          Text(
                            financeText(item['barcode']),
                            style: AppText.number.copyWith(
                              fontSize: 9,
                              color: AppColors.faint,
                            ),
                          ),
                      ],
                    ),
                  ),
                  Expanded(
                    flex: 1,
                    child: Text(
                      financeText(item['unit'], fallback: '—'),
                      style: const TextStyle(fontSize: 10, color: AppColors.muted),
                    ),
                  ),
                  Expanded(
                    flex: 1,
                    child: Text(
                      formatQty(financeNum(item['quantity'])),
                      style: AppText.number.copyWith(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  Expanded(
                    flex: 2,
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          formatQty(financeNum(item['currentStock'])),
                          style: AppText.number.copyWith(
                            fontSize: 11,
                            color: item['enough'] == false
                                ? AppColors.danger
                                : AppColors.ink2,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        Text(
                          '账面 ${formatQty(financeNum(item['rawStock']))} + 占 ${formatQty(financeNum(item['occupied']))}',
                          style: const TextStyle(
                            fontSize: 9,
                            color: AppColors.faint,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Expanded(
                    flex: 1,
                    child: Text(
                      formatMoney(financeNum(item['price'])),
                      style: AppText.number.copyWith(fontSize: 10.5),
                    ),
                  ),
                  Expanded(
                    flex: 1,
                    child: Text(
                      formatMoney(
                        financeNum(item['quantity']) * financeNum(item['price']),
                      ),
                      style: AppText.number.copyWith(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  Expanded(
                    flex: 1,
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: FinancePill(
                        text: item['enough'] == false ? '库存不足' : '充足',
                        tone: item['enough'] == false
                            ? FinanceTone.bad
                            : FinanceTone.ok,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          if (items.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 40),
              child: FinanceEmpty(title: '暂无明细', description: '销售单没有可出库商品'),
            ),
        ],
      ),
    );
  }
}
