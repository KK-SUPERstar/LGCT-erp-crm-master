import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'finance_sale_audit_sheet.dart';
import 'format.dart';
import 'sale_create_dialog.dart';
import 'theme.dart';

class FinanceReviewDecision {
  const FinanceReviewDecision({required this.status, required this.note});

  final String status;
  final String note;
}

Future<FinanceReviewDecision?> showFinanceReviewDialog(
  BuildContext context, {
  required String title,
  required String subtitle,
  required String decision,
  required Widget body,
  String approveLabel = '确认通过',
  String rejectLabel = '确认拒绝',
  String warning = '',
}) {
  return showDialog<FinanceReviewDecision>(
    context: context,
    barrierColor: const Color(0x800B1B33),
    builder: (context) => _FinanceReviewDialog(
      title: title,
      subtitle: subtitle,
      decision: decision,
      body: body,
      approveLabel: approveLabel,
      rejectLabel: rejectLabel,
      warning: warning,
    ),
  );
}

class _FinanceReviewDialog extends StatefulWidget {
  const _FinanceReviewDialog({
    required this.title,
    required this.subtitle,
    required this.decision,
    required this.body,
    required this.approveLabel,
    required this.rejectLabel,
    required this.warning,
  });

  final String title;
  final String subtitle;
  final String decision;
  final Widget body;
  final String approveLabel;
  final String rejectLabel;
  final String warning;

  @override
  State<_FinanceReviewDialog> createState() => _FinanceReviewDialogState();
}

class _FinanceReviewDialogState extends State<_FinanceReviewDialog> {
  final TextEditingController _note = TextEditingController();
  bool _showRequired = false;

  bool get _rejecting => widget.decision == 'rejected';

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  void _submit() {
    final note = _note.text.trim();
    if (_rejecting && note.isEmpty) {
      setState(() => _showRequired = true);
      return;
    }
    Navigator.of(context).pop(
      FinanceReviewDecision(status: widget.decision, note: note),
    );
  }

  @override
  Widget build(BuildContext context) {
    return FinanceDialogShell(
      title: widget.title,
      subtitle: widget.subtitle,
      width: 520,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          widget.body,
          if (widget.warning.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: AppColors.warningSoft,
                borderRadius: BorderRadius.circular(7),
              ),
              child: Row(
                children: [
                  const Icon(
                    Icons.warning_amber_rounded,
                    size: 15,
                    color: AppColors.warning,
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      widget.warning,
                      style: const TextStyle(
                        fontSize: 11,
                        color: AppColors.warning,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 12),
          Text(
            _rejecting ? '拒绝原因（必填）' : '审核意见（可选）',
            style: const TextStyle(
              fontSize: 11.5,
              color: AppColors.muted,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 6),
          TextField(
            controller: _note,
            autofocus: _rejecting,
            minLines: 3,
            maxLines: 4,
            onChanged: (_) {
              if (_showRequired && _note.text.trim().isNotEmpty) {
                setState(() => _showRequired = false);
              }
            },
            decoration: InputDecoration(
              hintText: _rejecting ? '请说明拒绝原因，便于业务修改后重提' : '可填写审核备注',
              errorText: _showRequired ? '拒绝必须填写原因' : null,
            ),
          ),
        ],
      ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('取消'),
          ),
          const SizedBox(width: 8),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: _rejecting ? AppColors.danger : AppColors.brand,
              foregroundColor: Colors.white,
            ),
            onPressed: _submit,
            child: Text(_rejecting ? widget.rejectLabel : widget.approveLabel),
          ),
        ],
      ),
    );
  }
}

/* -------------------------------------------------------------------------- */
/*                                销售单审价                                   */
/* -------------------------------------------------------------------------- */

class FinanceSaleAuditView extends StatefulWidget {
  const FinanceSaleAuditView({super.key, required this.controller});

  final AppController controller;

  @override
  State<FinanceSaleAuditView> createState() => _FinanceSaleAuditViewState();
}

class _FinanceSaleAuditViewState extends State<FinanceSaleAuditView> {
  List<Map<String, dynamic>> _all = const [];
  bool _loading = true;
  String _error = '';
  String _filter = 'pending';
  int _page = 1;
  int _size = 10;
  int _requestId = 0;

  List<Map<String, dynamic>> get _filtered {
    if (_filter == 'all') return _all;
    return _all.where((row) {
      return financeText(row['priceAuditStatus'], fallback: 'pending') == _filter;
    }).toList();
  }

  List<Map<String, dynamic>> get _paged {
    final start = (_page - 1) * _size;
    if (start >= _filtered.length) return const [];
    return _filtered.skip(start).take(_size).toList();
  }

  int get _totalPages {
    final count = _filtered.length;
    if (count <= 0) return 1;
    return (count / _size).ceil();
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = ++_requestId;
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final json = await widget.controller.api.getJson(
        'sale/list',
        query: {'page': '1', 'items': '1000'},
      );
      if (!mounted || id != _requestId) return;
      final rows = financeRows(json['result']);
      setState(() {
        _all = rows;
        _loading = false;
        if (_page > _totalPages) _page = _totalPages;
      });
    } catch (error) {
      if (!mounted || id != _requestId) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  Future<void> _openAudit(Map<String, dynamic> row) async {
    final result = await showFinanceSaleAuditSheet(
      context,
      controller: widget.controller,
      saleId: financeText(row['_id']),
    );
    if (result == null || !result.ok) return;
    await widget.controller.refreshFinanceSummary();
    await _load();
  }

  int _countFor(String status) {
    if (status == 'all') return _all.length;
    return _all.where((row) {
      return financeText(row['priceAuditStatus'], fallback: 'pending') == status;
    }).length;
  }

  double get _pageAmount => _paged.fold(
    0,
    (sum, row) => sum + financeNum(row['totalAmount']),
  );

  double get _pageProfit => _paged.fold(
    0,
    (sum, row) => sum + financeNum(row['grossProfit']),
  );

  bool get _hasNegativeProfit =>
      _paged.any((row) => financeNum(row['grossProfit']) < -0.005);

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '待审核单据',
              value: formatInt(_countFor('pending')),
              hint: '销售单价格与数量待财务核对',
              tone: FinanceTone.warn,
              icon: Icons.fact_check_outlined,
            ),
            FinanceMetricSpec(
              label: '本页金额',
              value: formatMoney(_pageAmount),
              hint: '当前筛选页销售金额',
              tone: FinanceTone.brand,
              icon: Icons.payments_outlined,
            ),
            FinanceMetricSpec(
              label: '本页毛利',
              value: formatMoney(_pageProfit),
              hint: _hasNegativeProfit ? '含负毛利单据，请重点核对' : '售价与成本差额',
              tone: _pageProfit >= 0 ? FinanceTone.ok : FinanceTone.bad,
              icon: Icons.trending_up_rounded,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 11, 16, 9),
                  child: FinanceModuleHeader(
                    title: '销售单据审核',
                    subtitle: '财务审核销售单价格与数量，通过后方可打印与出库',
                    count: _filtered.length,
                    actions: [
                      IconButton(
                        tooltip: '刷新',
                        onPressed: _loading ? null : _load,
                        icon: const Icon(Icons.refresh_rounded, size: 18),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 9),
                  child: Row(
                    children: [
                      for (final item in const [
                        ('pending', '待审核'),
                        ('approved', '已通过'),
                        ('rejected', '已驳回'),
                        ('all', '全部'),
                      ]) ...[
                        FinanceChip(
                          label: item.$2,
                          count: _countFor(item.$1),
                          selected: _filter == item.$1,
                          onTap: () => setState(() {
                            _filter = item.$1;
                            _page = 1;
                          }),
                        ),
                        const SizedBox(width: 6),
                      ],
                      const Spacer(),
                      if (!widget.controller.canAction('approve'))
                        const Text(
                          '当前账号无审核动作权限，仅可查看',
                          style: TextStyle(fontSize: 10.5, color: AppColors.faint),
                        ),
                      const SizedBox(width: 8),
                      FinancePager(
                        page: _page,
                        totalPages: _totalPages,
                        size: _size,
                        onPrev: _page > 1 ? () => setState(() => _page--) : null,
                        onNext: _page < _totalPages
                            ? () => setState(() => _page++)
                            : null,
                        onSize: (size) => setState(() {
                          _size = size;
                          _page = 1;
                        }),
                      ),
                    ],
                  ),
                ),
                if (_loading)
                  const SizedBox(
                    height: 2,
                    child: LinearProgressIndicator(minHeight: 2),
                  )
                else
                  const SizedBox(height: 2),
                const Divider(height: 1),
                Expanded(child: _table()),
                const Divider(height: 1),
                FinancePager(
                  page: _page,
                  totalPages: _totalPages,
                  size: _size,
                  onPrev: _page > 1 ? () => setState(() => _page--) : null,
                  onNext: _page < _totalPages
                      ? () => setState(() => _page++)
                      : null,
                  onSize: (size) => setState(() {
                    _size = size;
                    _page = 1;
                  }),
                  left: Text(
                    '共 ${_filtered.length} 张单据',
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

  Widget _table() {
    if (_error.isNotEmpty) {
      return FinanceEmpty(title: '加载失败', description: _error);
    }
    if (_loading && _all.isEmpty) {
      return const FinanceEmpty(title: '正在加载销售单据', loading: true);
    }
    final rows = _paged;
    if (rows.isEmpty) {
      return FinanceEmpty(
        title: '没有${switch (_filter) {
          'approved' => '已通过',
          'rejected' => '已驳回',
          _ => '待审核',
        }}销售单',
        description: '销售开单后会自动进入财务审价队列',
      );
    }
    return Column(
      children: [
        const FinanceTableHeader(
          cells: ['单号 / 客户', '下单日', '金额', '毛利', '审核状态', '操作'],
          flex: [3, 2, 2, 2, 2, 2],
        ),
        const Divider(height: 1),
        Expanded(
          child: ListView.separated(
            itemCount: rows.length,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.borderSoft),
            itemBuilder: (context, index) => _saleRow(rows[index]),
          ),
        ),
      ],
    );
  }

  Widget _saleRow(Map<String, dynamic> row) {
    final status = financeText(row['priceAuditStatus'], fallback: 'pending');
    final client = financeMap(row['client']);
    final clientName = financeText(
      client['name'],
      fallback: financeText(row['clientName'], fallback: '未指定客户'),
    );
    final number = financeNumberText(
      row['number'],
      fallback: financeText(row['_id']),
    );
    final gross = financeNum(row['grossProfit']);
    return InkWell(
      onTap: () => _openAudit(row),
      child: Container(
        height: 57,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Row(
          children: [
            Expanded(
              flex: 3,
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '#$number',
                    style: const TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: AppColors.ink,
                      fontFamily: 'Consolas',
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    clientName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 10, color: AppColors.faint),
                  ),
                ],
              ),
            ),
            Expanded(
              flex: 2,
              child: Text(
                financeDay(row['date']),
                style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
              ),
            ),
            Expanded(
              flex: 2,
              child: Text(
                formatMoney(financeNum(row['totalAmount'])),
                style: const TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink,
                ),
              ),
            ),
            Expanded(
              flex: 2,
              child: Text(
                formatMoney(gross),
                style: TextStyle(
                  fontSize: 11.5,
                  color: gross < 0 ? AppColors.danger : AppColors.success,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            Expanded(
              flex: 2,
              child: Align(
                alignment: Alignment.centerLeft,
                child: FinancePill(
                  text: switch (status) {
                    'approved' => '已通过 · 可打印',
                    'rejected' => '已驳回',
                    _ => '待审核',
                  },
                  tone: switch (status) {
                    'approved' => FinanceTone.ok,
                    'rejected' => FinanceTone.bad,
                    _ => FinanceTone.warn,
                  },
                ),
              ),
            ),
            Expanded(
              flex: 2,
              child: Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: () => _openAudit(row),
                  child: Text(status == 'approved' ? '查看审核' : '进入审核'),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/* -------------------------------------------------------------------------- */
/*                                商品改价审核                                 */
/* -------------------------------------------------------------------------- */

class FinanceProductAuditView extends StatefulWidget {
  const FinanceProductAuditView({super.key, required this.controller});

  final AppController controller;

  @override
  State<FinanceProductAuditView> createState() =>
      _FinanceProductAuditViewState();
}

class _FinanceProductAuditViewState extends State<FinanceProductAuditView> {
  List<Map<String, dynamic>> _rows = const [];
  int _page = 1;
  int _size = 10;
  int _count = 0;
  bool _loading = true;
  String _error = '';
  int _requestId = 0;

  int get _totalPages => _count <= 0 ? 1 : (_count / _size).ceil();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = ++_requestId;
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final json = await widget.controller.api.getJson(
        'product/list',
        query: {
          'page': '$_page',
          'items': '$_size',
          'auditStatus': 'pending',
        },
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
    } catch (error) {
      if (!mounted || id != _requestId) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  double get _pageRetail => _rows.fold(0, (sum, row) {
    final pending = financeNum(row['pendingRetailPrice']);
    return sum + (pending > 0 ? pending : financeNum(row['retailPrice']));
  });

  double get _pageCost => _rows.fold(0, (sum, row) {
    final pending = financeNum(row['pendingCostPrice']);
    return sum + (pending > 0 ? pending : financeNum(row['costPrice']));
  });

  Future<void> _review(
    Map<String, dynamic> row,
    String status,
  ) async {
    final decision = await showFinanceReviewDialog(
      context,
      title: status == 'approved' ? '通过商品改价' : '拒绝商品改价',
      subtitle: '${financeText(row['name'])} · ${financeText(row['barcode'])}',
      decision: status,
      body: _productReviewBody(row),
      warning: _retailWarning(row),
      approveLabel: '确认通过',
      rejectLabel: '确认拒绝',
    );
    if (decision == null || !mounted) return;
    try {
      final json = await widget.controller.api.patchJson(
        'product/review/${financeText(row['_id'])}',
        body: {'status': decision.status, 'note': decision.note},
      );
      if (!mounted) return;
      _toast(context, financeText(json['message'], fallback: '商品审核完成'));
      await widget.controller.refreshFinanceSummary();
      await _load();
    } catch (error) {
      if (!mounted) return;
      _toast(context, error.toString(), error: true);
    }
  }

  Widget _productReviewBody(Map<String, dynamic> row) {
    final oldCost = financeNum(row['costPrice']);
    final pendingCost = financeNum(row['pendingCostPrice']);
    final newCost = pendingCost > 0 ? pendingCost : oldCost;
    final oldRetail = financeNum(row['retailPrice']);
    final pendingRetail = financeNum(row['pendingRetailPrice']);
    final newRetail = pendingRetail > 0 ? pendingRetail : oldRetail;
    final oldMargin = oldRetail <= 0 ? 0.0 : (oldRetail - oldCost) / oldRetail * 100;
    final newMargin = newRetail <= 0 ? 0.0 : (newRetail - newCost) / newRetail * 100;
    final costDiff = newCost - oldCost;
    final retailDiff = newRetail - oldRetail;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(child: FinanceFieldTile(label: '商品', value: financeText(row['name']))),
            const SizedBox(width: 8),
            Expanded(child: FinanceFieldTile(label: '分类 / 库存', value: '${financeText(row['category'])} · ${formatQty(financeNum(row['stock']))} ${financeText(row['unit'], fallback: '')}')),
          ],
        ),
        const SizedBox(height: 10),
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: AppColors.surfaceAlt,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: AppColors.borderSoft),
          ),
          child: Column(
            children: [
              _priceLine('成本价', oldCost, newCost, costDiff),
              const SizedBox(height: 9),
              _priceLine('零售价', oldRetail, newRetail, retailDiff),
              const Divider(height: 18),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '单件毛利：${formatMoney(oldRetail - oldCost)} → ${formatMoney(newRetail - newCost)}',
                      style: const TextStyle(fontSize: 11, color: AppColors.ink2),
                    ),
                  ),
                  Text(
                    '毛利率 ${oldMargin.toStringAsFixed(1)}% → ${newMargin.toStringAsFixed(1)}%',
                    style: TextStyle(
                      fontSize: 11,
                      color: newMargin < 10 ? AppColors.danger : AppColors.success,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _priceLine(String label, double oldValue, double newValue, double diff) {
    final percent = oldValue <= 0 ? 0.0 : diff / oldValue * 100;
    return Row(
      children: [
        SizedBox(
          width: 54,
          child: Text(
            label,
            style: const TextStyle(fontSize: 11, color: AppColors.muted),
          ),
        ),
        Text(
          formatMoney(oldValue),
          style: const TextStyle(
            fontSize: 11.5,
            color: AppColors.faint,
            decoration: TextDecoration.lineThrough,
          ),
        ),
        const Padding(
          padding: EdgeInsets.symmetric(horizontal: 8),
          child: Icon(Icons.arrow_forward_rounded, size: 14, color: AppColors.faint),
        ),
        Text(
          formatMoney(newValue),
          style: const TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w700,
            color: AppColors.ink,
          ),
        ),
        const Spacer(),
        Text(
          '${diff >= 0 ? '+' : ''}${formatMoney(diff)}  ${diff >= 0 ? '↑' : '↓'}${percent.abs().toStringAsFixed(1)}%',
          style: TextStyle(
            fontSize: 10.5,
            color: diff > 0 ? AppColors.warning : AppColors.success,
            fontWeight: FontWeight.w600,
          ),
        ),
      ],
    );
  }

  String _retailWarning(Map<String, dynamic> row) {
    final oldRetail = financeNum(row['retailPrice']);
    final oldCost = financeNum(row['costPrice']);
    final pendingRetail = financeNum(row['pendingRetailPrice']);
    final pendingCost = financeNum(row['pendingCostPrice']);
    final newRetail = pendingRetail > 0 ? pendingRetail : oldRetail;
    final newCost = pendingCost > 0 ? pendingCost : oldCost;
    if (newRetail > 0 && newRetail < newCost) {
      return '待审零售价 ${formatMoney(newRetail)} 低于成本价 ${formatMoney(newCost)}，通过后将产生负毛利。';
    }
    final newMargin = newRetail <= 0 ? 0.0 : (newRetail - newCost) / newRetail * 100;
    final oldMargin = oldRetail <= 0 ? 0.0 : (oldRetail - oldCost) / oldRetail * 100;
    if (newMargin < oldMargin) {
      return '毛利率将由 ${oldMargin.toStringAsFixed(1)}% 变为 ${newMargin.toStringAsFixed(1)}%，请确认调价空间。';
    }
    return '';
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '待审核商品',
              value: formatInt(_count),
              hint: '价格变更提交后等待财务确认',
              tone: FinanceTone.warn,
              icon: Icons.price_change_outlined,
            ),
            FinanceMetricSpec(
              label: '本页合计标价',
              value: formatMoney(_pageRetail),
              hint: '按待审零售价汇总',
              tone: FinanceTone.brand,
              icon: Icons.sell_outlined,
            ),
            FinanceMetricSpec(
              label: '本页合计成本',
              value: formatMoney(_pageCost),
              hint: '按待审成本价汇总',
              tone: FinanceTone.neutral,
              icon: Icons.inventory_2_outlined,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 11, 16, 9),
                  child: FinanceModuleHeader(
                    title: '商品改价审核',
                    subtitle: '商品价格变更需审核通过，才写入正式成本价与零售价',
                    count: _count,
                    actions: [
                      IconButton(
                        tooltip: '刷新',
                        onPressed: _loading ? null : _load,
                        icon: const Icon(Icons.refresh_rounded, size: 18),
                      ),
                    ],
                  ),
                ),
                if (_loading)
                  const SizedBox(
                    height: 2,
                    child: LinearProgressIndicator(minHeight: 2),
                  )
                else
                  const SizedBox(height: 2),
                Expanded(child: _table()),
                const Divider(height: 1),
                FinancePager(
                  page: _page,
                  totalPages: _totalPages,
                  size: _size,
                  onPrev: _page > 1 ? () => setState(() => _page--) : null,
                  onNext: _page < _totalPages
                      ? () => setState(() => _page++)
                      : null,
                  onSize: (size) => setState(() {
                    _size = size;
                    _page = 1;
                  }),
                  left: Text(
                    '共 $_count 个待审商品',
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

  Widget _table() {
    if (_error.isNotEmpty) {
      return FinanceEmpty(title: '加载失败', description: _error);
    }
    if (_loading && _rows.isEmpty) {
      return const FinanceEmpty(title: '正在加载待审商品', loading: true);
    }
    if (_rows.isEmpty) {
      return const FinanceEmpty(
        title: '没有待审核商品',
        description: '商品价格变更提交后会出现在这里',
      );
    }
    return Column(
      children: [
        const FinanceTableHeader(
          cells: ['商品 / 条码', '分类', '成本价（待审）', '零售价（待审）', '毛利变化', '操作'],
          flex: [3, 2, 2, 2, 2, 2],
        ),
        const Divider(height: 1),
        Expanded(
          child: ListView.separated(
            itemCount: _rows.length,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.borderSoft),
            itemBuilder: (context, index) => _productRow(_rows[index]),
          ),
        ),
      ],
    );
  }

  Widget _productRow(Map<String, dynamic> row) {
    final oldCost = financeNum(row['costPrice']);
    final pendingCost = financeNum(row['pendingCostPrice']);
    final newCost = pendingCost > 0 ? pendingCost : oldCost;
    final oldRetail = financeNum(row['retailPrice']);
    final pendingRetail = financeNum(row['pendingRetailPrice']);
    final newRetail = pendingRetail > 0 ? pendingRetail : oldRetail;
    final newMargin = newRetail <= 0 ? 0.0 : (newRetail - newCost) / newRetail * 100;
    final retailChanged = (newRetail - oldRetail).abs() > 0.005;
    final costChanged = (newCost - oldCost).abs() > 0.005;
    return InkWell(
      onTap: () => _review(row, 'approved'),
      child: Container(
        height: 61,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Row(
          children: [
            Expanded(
              flex: 3,
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    financeText(row['name']),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w600,
                      color: AppColors.ink,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    financeText(row['barcode'], fallback: '无条码'),
                    style: const TextStyle(
                      fontSize: 9.5,
                      color: AppColors.faint,
                      fontFamily: 'Consolas',
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              flex: 2,
              child: Text(
                financeText(row['category']),
                style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
              ),
            ),
            Expanded(
              flex: 2,
              child: _priceChange(oldCost, newCost, costChanged),
            ),
            Expanded(
              flex: 2,
              child: _priceChange(oldRetail, newRetail, retailChanged),
            ),
            Expanded(
              flex: 2,
              child: Text(
                '${newMargin.toStringAsFixed(1)}%',
                style: TextStyle(
                  fontSize: 11,
                  color: newMargin < 10 ? AppColors.danger : AppColors.ink2,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            Expanded(
              flex: 2,
              child: Row(
                children: [
                  TextButton(
                    onPressed: () => _review(row, 'approved'),
                    child: const Text('通过'),
                  ),
                  TextButton(
                    onPressed: () => _review(row, 'rejected'),
                    style: TextButton.styleFrom(foregroundColor: AppColors.danger),
                    child: const Text('拒绝'),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _priceChange(double oldValue, double newValue, bool changed) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Text(
          formatMoney(newValue),
          style: const TextStyle(
            fontSize: 11,
            color: AppColors.ink,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(height: 1),
        Text(
          changed ? '原 ${formatMoney(oldValue)}' : '未提交变更',
          style: const TextStyle(fontSize: 9, color: AppColors.faint),
        ),
      ],
    );
  }
}

/* -------------------------------------------------------------------------- */
/*                                销售退货审核                                 */
/* -------------------------------------------------------------------------- */

class FinanceSalesReturnView extends StatefulWidget {
  const FinanceSalesReturnView({super.key, required this.controller});

  final AppController controller;

  @override
  State<FinanceSalesReturnView> createState() => _FinanceSalesReturnViewState();
}

class _FinanceSalesReturnViewState extends State<FinanceSalesReturnView> {
  List<Map<String, dynamic>> _all = const [];
  bool _loading = true;
  String _error = '';
  int _page = 1;
  int _size = 10;
  int _requestId = 0;

  int get _totalPages =>
      _all.isEmpty ? 1 : (_all.length / _size).ceil();

  List<Map<String, dynamic>> get _paged {
    final start = (_page - 1) * _size;
    if (start >= _all.length) return const [];
    return _all.skip(start).take(_size).toList();
  }

  int get _pendingCount => _all.where((row) {
    return financeText(row['financeStatus'], fallback: 'pending') == 'pending';
  }).length;

  double get _pageRefund => _paged.fold(
    0,
    (sum, row) => sum + financeNum(row['totalAmount']),
  );

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = ++_requestId;
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final json = await widget.controller.api.getJson(
        'salesreturn/list',
        query: {'page': '1', 'items': '1000'},
      );
      if (!mounted || id != _requestId) return;
      setState(() {
        _all = financeRows(json['result']);
        _loading = false;
      });
    } catch (error) {
      if (!mounted || id != _requestId) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  Future<void> _inspect(Map<String, dynamic> row) async {
    final client = financeMap(row['client']);
    final status = financeText(row['financeStatus'], fallback: 'pending');
    await showDialog<void>(
      context: context,
      builder: (context) => FinanceDialogShell(
        title: '销售退货单 #${financeNumberText(row['number'])}',
        subtitle: status == 'confirmed'
            ? '财务已确认，应收与库存已处理'
            : '财务已拒绝，库存已回滚',
        width: 500,
        footer: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            FilledButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('关闭'),
            ),
          ],
        ),
        child: Column(
          children: [
            Row(
              children: [
                Expanded(
                  child: FinanceFieldTile(
                    label: '客户',
                    value: financeText(client['name'], fallback: '未指定客户'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: FinanceFieldTile(
                    label: '退款金额',
                    value: formatMoney(financeNum(row['totalAmount'])),
                    valueColor: AppColors.warning,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            FinanceFieldTile(
              label: '退货原因',
              wide: true,
              value: financeText(row['reason'], fallback: '未填写'),
            ),
            const SizedBox(height: 8),
            FinanceFieldTile(
              label: '财务备注',
              wide: true,
              value: financeText(row['financeNote'], fallback: '未填写'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _review(Map<String, dynamic> row, String status) async {
    final client = financeMap(row['client']);
    final decision = await showFinanceReviewDialog(
      context,
      title: status == 'confirmed' ? '确认销售退货' : '拒绝销售退货',
      subtitle: '退货单 #${financeNumberText(row['number'])}',
      decision: status == 'confirmed' ? 'approved' : 'rejected',
      body: Column(
        children: [
          Row(
            children: [
              Expanded(
                child: FinanceFieldTile(
                  label: '客户',
                  value: financeText(client['name'], fallback: '未指定客户'),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FinanceFieldTile(
                  label: '退款金额',
                  value: formatMoney(financeNum(row['totalAmount'])),
                  valueColor: AppColors.warning,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          FinanceFieldTile(
            label: '退货原因',
            wide: true,
            value: financeText(row['reason'], fallback: '未填写'),
          ),
          if (status == 'confirmed') ...[
            const SizedBox(height: 10),
            const Text(
              '确认后将冲减原销售单应收并恢复库存；拒绝则回滚退货占用的库存。',
              style: TextStyle(fontSize: 11, color: AppColors.muted),
            ),
          ],
        ],
      ),
      warning: status == 'confirmed'
          ? '确认后不可直接撤回，请核对退货数量与退款金额。'
          : '',
    );
    if (decision == null || !mounted) return;
    try {
      final json = await widget.controller.api.patchJson(
        'salesreturn/finance/${financeText(row['_id'])}',
        body: {'status': status, 'note': decision.note},
      );
      if (!mounted) return;
      _toast(context, financeText(json['message'], fallback: '退货单已处理'));
      await widget.controller.refreshFinanceSummary();
      await _load();
    } catch (error) {
      if (!mounted) return;
      _toast(context, error.toString(), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '退货单总数',
              value: formatInt(_all.length),
              hint: '含待确认、已确认与已拒绝',
              tone: FinanceTone.brand,
              icon: Icons.assignment_return_outlined,
            ),
            FinanceMetricSpec(
              label: '待确认',
              value: formatInt(_pendingCount),
              hint: '财务确认后冲减应收与库存',
              tone: FinanceTone.warn,
              icon: Icons.pending_actions_outlined,
            ),
            FinanceMetricSpec(
              label: '本页退款金额',
              value: formatMoney(_pageRefund),
              hint: '当前筛选页退货金额',
              tone: FinanceTone.bad,
              icon: Icons.currency_exchange_rounded,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 11, 16, 9),
                  child: FinanceModuleHeader(
                    title: '销售退货审核',
                    subtitle: '财务确认退货单，确认后冲减应收与库存',
                    count: _all.length,
                    actions: [
                      IconButton(
                        tooltip: '刷新',
                        onPressed: _loading ? null : _load,
                        icon: const Icon(Icons.refresh_rounded, size: 18),
                      ),
                    ],
                  ),
                ),
                if (_loading)
                  const SizedBox(
                    height: 2,
                    child: LinearProgressIndicator(minHeight: 2),
                  )
                else
                  const SizedBox(height: 2),
                Expanded(child: _table()),
                const Divider(height: 1),
                FinancePager(
                  page: _page,
                  totalPages: _totalPages,
                  size: _size,
                  onPrev: _page > 1 ? () => setState(() => _page--) : null,
                  onNext: _page < _totalPages
                      ? () => setState(() => _page++)
                      : null,
                  onSize: (size) => setState(() {
                    _size = size;
                    _page = 1;
                  }),
                  left: Text(
                    '共 ${_all.length} 张退货单',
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

  Widget _table() {
    if (_error.isNotEmpty) {
      return FinanceEmpty(title: '加载失败', description: _error);
    }
    if (_loading && _all.isEmpty) {
      return const FinanceEmpty(title: '正在加载退货单', loading: true);
    }
    if (_all.isEmpty) {
      return const FinanceEmpty(
        title: '暂无销售退货单',
        description: '销售退货创建后会进入财务确认队列',
      );
    }
    return Column(
      children: [
        const FinanceTableHeader(
          cells: ['退货单号 / 客户', '退货日', '退款金额', '状态', '操作'],
          flex: [3, 2, 2, 2, 3],
        ),
        const Divider(height: 1),
        Expanded(
          child: ListView.separated(
            itemCount: _paged.length,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.borderSoft),
            itemBuilder: (context, index) => _returnRow(_paged[index]),
          ),
        ),
      ],
    );
  }

  Widget _returnRow(Map<String, dynamic> row) {
    final status = financeText(row['financeStatus'], fallback: 'pending');
    final client = financeMap(row['client']);
    final confirmed = status == 'confirmed';
    final rejected = status == 'rejected';
    return Container(
      height: 58,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Row(
        children: [
          Expanded(
            flex: 3,
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '#${financeNumberText(row['number'])}',
                  style: const TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                    fontFamily: 'Consolas',
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  financeText(client['name'], fallback: '未指定客户'),
                  style: const TextStyle(fontSize: 10, color: AppColors.faint),
                ),
              ],
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              financeDay(row['date']),
              style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              formatMoney(financeNum(row['totalAmount'])),
              style: const TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: AppColors.warning,
              ),
            ),
          ),
          Expanded(
            flex: 2,
            child: Align(
              alignment: Alignment.centerLeft,
              child: FinancePill(
                text: confirmed
                    ? '已确认'
                    : rejected
                    ? '已拒绝'
                    : '待确认',
                tone: confirmed
                    ? FinanceTone.ok
                    : rejected
                    ? FinanceTone.bad
                    : FinanceTone.warn,
              ),
            ),
          ),
          Expanded(
            flex: 3,
            child: Row(
              children: [
                if (!confirmed && !rejected) ...[
                  TextButton(
                    onPressed: () => _review(row, 'confirmed'),
                    child: const Text('确认'),
                  ),
                  TextButton(
                    onPressed: () => _review(row, 'rejected'),
                    style: TextButton.styleFrom(foregroundColor: AppColors.danger),
                    child: const Text('拒绝'),
                  ),
                ] else
                  TextButton(
                    onPressed: () => _inspect(row),
                    child: const Text('查看结果'),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/* -------------------------------------------------------------------------- */
/*                                采购单审核                                   */
/* -------------------------------------------------------------------------- */

class FinancePurchaseAuditView extends StatefulWidget {
  const FinancePurchaseAuditView({super.key, required this.controller});

  final AppController controller;

  @override
  State<FinancePurchaseAuditView> createState() =>
      _FinancePurchaseAuditViewState();
}

class _FinancePurchaseAuditViewState extends State<FinancePurchaseAuditView> {
  List<Map<String, dynamic>> _rows = const [];
  int _page = 1;
  int _size = 10;
  int _count = 0;
  bool _loading = true;
  String _error = '';
  int _requestId = 0;

  int get _totalPages => _count <= 0 ? 1 : (_count / _size).ceil();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = ++_requestId;
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final json = await widget.controller.api.getJson(
        'purchase/list',
        query: {
          'page': '$_page',
          'items': '$_size',
          'auditStatus': 'pending',
        },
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
    } catch (error) {
      if (!mounted || id != _requestId) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  double get _pageAmount => _rows.fold(
    0,
    (sum, row) => sum + financeNum(row['totalAmount']),
  );

  int get _supplierCount => _rows
      .map((row) {
        final supplier = financeMap(row['supplier']);
        return financeText(
          supplier['_id'],
          fallback: financeText(row['supplier']),
        );
      })
      .where((id) => id.isNotEmpty && id != '—')
      .toSet()
      .length;

  Future<void> _review(Map<String, dynamic> row, String status) async {
    final supplier = financeMap(row['supplier']);
    final decision = await showFinanceReviewDialog(
      context,
      title: status == 'approved' ? '通过采购单' : '拒绝采购单',
      subtitle: '采购单 #${financeNumberText(row['number'])}',
      decision: status,
      body: Column(
        children: [
          Row(
            children: [
              Expanded(
                child: FinanceFieldTile(
                  label: '供应商',
                  value: financeText(supplier['name'], fallback: '未指定供应商'),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FinanceFieldTile(
                  label: '采购金额',
                  value: formatMoney(financeNum(row['totalAmount'])),
                  valueColor: AppColors.warning,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          FinanceFieldTile(
            label: '采购备注',
            wide: true,
            value: financeText(row['note'], fallback: '未填写'),
          ),
          if (status == 'approved') ...[
            const SizedBox(height: 10),
            const Text(
              '通过后仓库方可收货入库；采购价格写入正式采购单。',
              style: TextStyle(fontSize: 11, color: AppColors.muted),
            ),
          ],
        ],
      ),
      warning: status == 'approved'
          ? '请核对采购价格、数量与供应商，通过后进入收货流程。'
          : '',
    );
    if (decision == null || !mounted) return;
    try {
      final json = await widget.controller.api.patchJson(
        'purchase/audit/${financeText(row['_id'])}',
        body: {'status': status, 'note': decision.note},
      );
      if (!mounted) return;
      _toast(context, financeText(json['message'], fallback: '采购单审核完成'));
      await widget.controller.refreshFinanceSummary();
      await _load();
    } catch (error) {
      if (!mounted) return;
      _toast(context, error.toString(), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '待审核采购单',
              value: formatInt(_count),
              hint: '采购价与数量等待财务确认',
              tone: FinanceTone.warn,
              icon: Icons.rule_folder_outlined,
            ),
            FinanceMetricSpec(
              label: '本页采购金额',
              value: formatMoney(_pageAmount),
              hint: '当前页订单合计',
              tone: FinanceTone.brand,
              icon: Icons.shopping_cart_outlined,
            ),
            FinanceMetricSpec(
              label: '本页供应商',
              value: formatInt(_supplierCount),
              hint: '去重后的供应商数量',
              tone: FinanceTone.neutral,
              icon: Icons.local_shipping_outlined,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 11, 16, 9),
                  child: FinanceModuleHeader(
                    title: '采购单审核',
                    subtitle: '采购单需财务审核价格，通过后方可收货入库',
                    count: _count,
                    actions: [
                      IconButton(
                        tooltip: '刷新',
                        onPressed: _loading ? null : _load,
                        icon: const Icon(Icons.refresh_rounded, size: 18),
                      ),
                    ],
                  ),
                ),
                if (_loading)
                  const SizedBox(
                    height: 2,
                    child: LinearProgressIndicator(minHeight: 2),
                  )
                else
                  const SizedBox(height: 2),
                Expanded(child: _table()),
                const Divider(height: 1),
                FinancePager(
                  page: _page,
                  totalPages: _totalPages,
                  size: _size,
                  onPrev: _page > 1 ? () => setState(() => _page--) : null,
                  onNext: _page < _totalPages
                      ? () => setState(() => _page++)
                      : null,
                  onSize: (size) => setState(() {
                    _size = size;
                    _page = 1;
                  }),
                  left: Text(
                    '共 $_count 张待审采购单',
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

  Widget _table() {
    if (_error.isNotEmpty) {
      return FinanceEmpty(title: '加载失败', description: _error);
    }
    if (_loading && _rows.isEmpty) {
      return const FinanceEmpty(title: '正在加载采购单', loading: true);
    }
    if (_rows.isEmpty) {
      return const FinanceEmpty(
        title: '没有待审核采购单',
        description: '采购开单提交后会进入财务审核队列',
      );
    }
    return Column(
      children: [
        const FinanceTableHeader(
          cells: ['采购单号 / 供应商', '下单日', '金额', '审核状态', '操作'],
          flex: [3, 2, 2, 2, 3],
        ),
        const Divider(height: 1),
        Expanded(
          child: ListView.separated(
            itemCount: _rows.length,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.borderSoft),
            itemBuilder: (context, index) => _purchaseRow(_rows[index]),
          ),
        ),
      ],
    );
  }

  Widget _purchaseRow(Map<String, dynamic> row) {
    final supplier = financeMap(row['supplier']);
    return Container(
      height: 58,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Row(
        children: [
          Expanded(
            flex: 3,
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '#${financeNumberText(row['number'])}',
                  style: const TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                    fontFamily: 'Consolas',
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  financeText(supplier['name'], fallback: '未指定供应商'),
                  style: const TextStyle(fontSize: 10, color: AppColors.faint),
                ),
              ],
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              financeDay(row['date']),
              style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              formatMoney(financeNum(row['totalAmount'])),
              style: const TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: AppColors.ink,
              ),
            ),
          ),
          const Expanded(
            flex: 2,
            child: Align(
              alignment: Alignment.centerLeft,
              child: FinancePill(text: '待审核', tone: FinanceTone.warn),
            ),
          ),
          Expanded(
            flex: 3,
            child: Row(
              children: [
                TextButton(
                  onPressed: () => _review(row, 'approved'),
                  child: const Text('通过'),
                ),
                TextButton(
                  onPressed: () => _review(row, 'rejected'),
                  style: TextButton.styleFrom(foregroundColor: AppColors.danger),
                  child: const Text('拒绝'),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/* -------------------------------------------------------------------------- */
/*                                客户报价审核                                 */
/* -------------------------------------------------------------------------- */

class FinanceQuoteAuditView extends StatefulWidget {
  const FinanceQuoteAuditView({super.key, required this.controller});

  final AppController controller;

  @override
  State<FinanceQuoteAuditView> createState() => _FinanceQuoteAuditViewState();
}

class _FinanceQuoteAuditViewState extends State<FinanceQuoteAuditView> {
  List<Map<String, dynamic>> _rows = const [];
  bool _loading = true;
  String _error = '';
  String? _converting;
  int _requestId = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = ++_requestId;
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final json = await widget.controller.api.getJson(
        'quote/list',
        query: {'page': '1', 'items': '1000'},
      );
      if (!mounted || id != _requestId) return;
      setState(() {
        _rows = financeRows(json['result']);
        _loading = false;
      });
    } catch (error) {
      if (!mounted || id != _requestId) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  int get _pending => _rows
      .where((row) => financeText(row['status'], fallback: 'pending') == 'pending')
      .length;

  int get _approved => _rows
      .where((row) => financeText(row['status']) == 'approved')
      .length;

  double get _total => _rows.fold(
    0,
    (sum, row) => sum + financeNum(row['totalAmount']),
  );

  Future<void> _inspectQuote(Map<String, dynamic> row) async {
    final client = financeMap(row['client']);
    await showDialog<void>(
      context: context,
      builder: (context) => FinanceDialogShell(
        title: '报价单 #${financeNumberText(row['number'])}',
        subtitle: '该报价单已被拒绝，修改报价后需重新提交审核',
        width: 500,
        footer: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            FilledButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('关闭'),
            ),
          ],
        ),
        child: Column(
          children: [
            Row(
              children: [
                Expanded(
                  child: FinanceFieldTile(
                    label: '客户',
                    value: financeText(client['name'], fallback: '未指定客户'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: FinanceFieldTile(
                    label: '报价金额',
                    value: formatMoney(financeNum(row['totalAmount'])),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            FinanceFieldTile(
              label: '拒绝原因',
              wide: true,
              value: financeText(row['reviewNote'], fallback: '未填写'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _review(Map<String, dynamic> row, String status) async {
    final client = financeMap(row['client']);
    final decision = await showFinanceReviewDialog(
      context,
      title: status == 'approved' ? '通过客户报价' : '拒绝客户报价',
      subtitle: '报价单 #${financeNumberText(row['number'])}',
      decision: status,
      body: Row(
        children: [
          Expanded(
            child: FinanceFieldTile(
              label: '客户',
              value: financeText(client['name'], fallback: '未指定客户'),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: FinanceFieldTile(
              label: '报价金额',
              value: formatMoney(financeNum(row['totalAmount'])),
              valueColor: AppColors.brand,
            ),
          ),
        ],
      ),
      warning: status == 'approved'
          ? '通过后可转为销售单或发票；报价金额即销售/开票金额。'
          : '',
    );
    if (decision == null || !mounted) return;
    try {
      final json = await widget.controller.api.patchJson(
        'quote/review/${financeText(row['_id'])}',
        body: {'status': status, 'note': decision.note},
      );
      if (!mounted) return;
      _toast(context, financeText(json['message'], fallback: '报价审核完成'));
      await _load();
    } catch (error) {
      if (!mounted) return;
      _toast(context, error.toString(), error: true);
    }
  }

  Future<void> _toSale(Map<String, dynamic> row) async {
    if (!widget.controller.hasModule('sale') ||
        !widget.controller.hasModule('customer')) {
      _toast(context, '转销售单需要销售模块与客户模块权限，请先联系管理员授权', error: true);
      return;
    }
    final client = financeMap(row['client']);
    final clientId = financeText(
      client['_id'],
      fallback: financeText(row['client'], fallback: ''),
    );
    if (clientId.isEmpty || clientId == '—') {
      _toast(context, '该报价单没有关联客户，无法转销售单', error: true);
      return;
    }
    final items = financeRows(row['items']);
    final prefill = <({String productId, double quantity, double price})>[];
    for (final item in items) {
      final product = financeMap(item['product']);
      final productId = financeText(
        product['_id'],
        fallback: financeText(item['product'], fallback: ''),
      );
      if (productId.isEmpty || productId == '—') continue;
      prefill.add((
        productId: productId,
        quantity: financeNum(item['quantity'], 1),
        price: financeNum(item['price']),
      ));
    }
    final result = await showSaleCreateDialog(
      context,
      controller: widget.controller,
      initialClientId: clientId,
      initialNote: '由报价单 #${financeNumberText(row['number'])} 转入',
      initialLines: prefill.isEmpty ? null : prefill,
    );
    if (result == null || !result.ok || !mounted) return;
    _toast(context, result.message);
    await widget.controller.refresh(silent: true);
    await _load();
  }

  Future<void> _toInvoice(Map<String, dynamic> row) async {
    if (!widget.controller.hasModule('invoice')) {
      _toast(context, '转发票需要发票模块权限，请先联系管理员授权', error: true);
      return;
    }
    setState(() => _converting = financeText(row['_id']));
    try {
      final json = await widget.controller.api.postJson(
        'quote/convert/${financeText(row['_id'])}',
      );
      if (!mounted) return;
      setState(() => _converting = null);
      final invoice = financeMap(json['result']);
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('发票已生成'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                '发票号：${financeText(invoice['number'], fallback: '—')}',
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: AppColors.ink,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                '金额：${formatMoney(financeNum(invoice['total']))}',
                style: const TextStyle(fontSize: 12, color: AppColors.ink2),
              ),
              const SizedBox(height: 8),
              Text(
                financeText(
                  json['message'],
                  fallback: '已由报价单生成发票，可在发票模块继续查看与打印。',
                ),
                style: const TextStyle(fontSize: 11, color: AppColors.muted),
              ),
            ],
          ),
          actions: [
            FilledButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('知道了'),
            ),
          ],
        ),
      );
      await _load();
    } catch (error) {
      if (!mounted) return;
      setState(() => _converting = null);
      _toast(context, error.toString(), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '待审核报价',
              value: formatInt(_pending),
              hint: '报价金额与折扣等待确认',
              tone: FinanceTone.warn,
              icon: Icons.request_quote_outlined,
            ),
            FinanceMetricSpec(
              label: '已通过',
              value: formatInt(_approved),
              hint: '可转销售单或发票',
              tone: FinanceTone.ok,
              icon: Icons.verified_outlined,
            ),
            FinanceMetricSpec(
              label: '报价总额',
              value: formatMoney(_total),
              hint: '全部报价单合计',
              tone: FinanceTone.brand,
              icon: Icons.summarize_outlined,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 11, 16, 9),
                  child: FinanceModuleHeader(
                    title: '客户报价审核',
                    subtitle: '报价金额与折扣需审核，通过后可转为销售单',
                    count: _rows.length,
                    actions: [
                      IconButton(
                        tooltip: '刷新',
                        onPressed: _loading ? null : _load,
                        icon: const Icon(Icons.refresh_rounded, size: 18),
                      ),
                    ],
                  ),
                ),
                if (_loading)
                  const SizedBox(
                    height: 2,
                    child: LinearProgressIndicator(minHeight: 2),
                  )
                else
                  const SizedBox(height: 2),
                Expanded(child: _table()),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _table() {
    if (_error.isNotEmpty) {
      return FinanceEmpty(title: '加载失败', description: _error);
    }
    if (_loading && _rows.isEmpty) {
      return const FinanceEmpty(title: '正在加载报价单', loading: true);
    }
    if (_rows.isEmpty) {
      return const FinanceEmpty(
        title: '暂无报价单',
        description: '销售人提交报价后会出现在这里',
      );
    }
    return Column(
      children: [
        const FinanceTableHeader(
          cells: ['报价单号 / 客户', '报价日', '金额', '状态', '操作'],
          flex: [3, 2, 2, 2, 4],
        ),
        const Divider(height: 1),
        Expanded(
          child: ListView.separated(
            itemCount: _rows.length,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.borderSoft),
            itemBuilder: (context, index) => _quoteRow(_rows[index]),
          ),
        ),
      ],
    );
  }

  Widget _quoteRow(Map<String, dynamic> row) {
    final status = financeText(row['status'], fallback: 'pending');
    final client = financeMap(row['client']);
    final approved = status == 'approved';
    final rejected = status == 'rejected';
    final canConvertSale = widget.controller.hasModule('sale') &&
        widget.controller.hasModule('customer');
    final canConvertInvoice = widget.controller.hasModule('invoice');
    return Container(
      height: 58,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Row(
        children: [
          Expanded(
            flex: 3,
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '#${financeNumberText(row['number'])}',
                  style: const TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                    fontFamily: 'Consolas',
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  financeText(client['name'], fallback: '未指定客户'),
                  style: const TextStyle(fontSize: 10, color: AppColors.faint),
                ),
              ],
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              financeDay(row['date']),
              style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              formatMoney(financeNum(row['totalAmount'])),
              style: const TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: AppColors.ink,
              ),
            ),
          ),
          Expanded(
            flex: 2,
            child: Align(
              alignment: Alignment.centerLeft,
              child: FinancePill(
                text: approved
                    ? '已通过'
                    : rejected
                    ? '已拒绝'
                    : '待审核',
                tone: approved
                    ? FinanceTone.ok
                    : rejected
                    ? FinanceTone.bad
                    : FinanceTone.warn,
              ),
            ),
          ),
          Expanded(
            flex: 4,
            child: Row(
              children: [
                if (approved) ...[
                  Tooltip(
                    message: canConvertSale ? '带客户与报价明细打开销售开单' : '需销售与客户模块',
                    child: TextButton(
                      onPressed: canConvertSale ? () => _toSale(row) : null,
                      child: const Text('转销售单'),
                    ),
                  ),
                  Tooltip(
                    message: canConvertInvoice ? '生成发票并显示发票号' : '需发票模块',
                    child: TextButton(
                      onPressed: canConvertInvoice && _converting == null
                          ? () => _toInvoice(row)
                          : null,
                      child: Text(
                        _converting == financeText(row['_id']) ? '转换中…' : '转发票',
                      ),
                    ),
                  ),
                ] else if (rejected) ...[
                  TextButton(
                    onPressed: () => _review(row, 'approved'),
                    child: const Text('撤销驳回'),
                  ),
                  TextButton(
                    onPressed: () => _inspectQuote(row),
                    style: TextButton.styleFrom(foregroundColor: AppColors.danger),
                    child: const Text('查看原因'),
                  ),
                ] else ...[
                  TextButton(
                    onPressed: () => _review(row, 'approved'),
                    child: const Text('通过'),
                  ),
                  TextButton(
                    onPressed: () => _review(row, 'rejected'),
                    style: TextButton.styleFrom(foregroundColor: AppColors.danger),
                    child: const Text('拒绝'),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

void _toast(BuildContext context, String message, {bool error = false}) {
  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(
      content: Text(message),
      backgroundColor: error ? AppColors.danger : AppColors.ink,
      duration: const Duration(seconds: 3),
    ),
  );
}
