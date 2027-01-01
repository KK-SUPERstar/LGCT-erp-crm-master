import 'dart:io';

import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'finance_payment_dialog.dart';
import 'format.dart';
import 'models.dart';
import 'sale_create_dialog.dart';
import 'sale_detail_sheet.dart';
import 'theme.dart';

/// CSV 单元格中和：Excel/WPS 会把以 = + - @ 开头的单元格当公式执行
/// （DDE 可拉起外部程序，CWE-1236）。导出统一经此转义：危险首字符前置
/// 英文单引号，含逗号/引号/换行时整体加引号。
String csvCell(String value) {
  var v = value;
  if (v.isNotEmpty && const ['=', '+', '-', '@', '\t', '\r'].contains(v[0])) {
    v = "'$v";
  }
  final needsQuote =
      v.contains(',') ||
      v.contains('"') ||
      v.contains('\n') ||
      v.contains('\r');
  return needsQuote ? '"${v.replaceAll('"', '""')}"' : v;
}

enum _SaleStage { pending, approved, outbound, done, cancelled, rejected }

extension _SaleStageInfo on _SaleStage {
  String get label => switch (this) {
    _SaleStage.pending => '待审核',
    _SaleStage.approved => '已审核',
    _SaleStage.outbound => '已出库',
    _SaleStage.done => '已完成',
    _SaleStage.cancelled => '已取消',
    _SaleStage.rejected => '已驳回',
  };

  Color get color => switch (this) {
    _SaleStage.pending => AppColors.warning,
    _SaleStage.approved => AppColors.brand,
    _SaleStage.outbound => const Color(0xFF2563B6),
    _SaleStage.done => AppColors.success,
    _SaleStage.cancelled => AppColors.danger,
    _SaleStage.rejected => AppColors.danger,
  };

  Color get soft => switch (this) {
    _SaleStage.pending => AppColors.warningSoft,
    _SaleStage.approved => AppColors.brandSoft,
    _SaleStage.outbound => const Color(0xFFE8F1FB),
    _SaleStage.done => AppColors.successSoft,
    _SaleStage.cancelled => AppColors.dangerSoft,
    _SaleStage.rejected => AppColors.dangerSoft,
  };
}

_SaleStage _stageOf(Sale sale) {
  if (sale.isCancelled) return _SaleStage.cancelled;
  if (sale.priceAuditStatus == 'rejected') return _SaleStage.rejected;
  if (sale.priceAuditStatus != 'approved') return _SaleStage.pending;
  final total = sale.totalAmount;
  if (sale.isDelivered &&
      total > 0 &&
      sale.paidAmount >= total - 0.005) {
    return _SaleStage.done;
  }
  if (sale.isDelivered) return _SaleStage.outbound;
  return _SaleStage.approved;
}

class SalesView extends StatefulWidget {
  const SalesView({super.key, required this.controller});

  final AppController controller;

  @override
  State<SalesView> createState() => _SalesViewState();
}

class _SalesViewState extends State<SalesView> {
  final TextEditingController _search = TextEditingController();
  final ScrollController _scroll = ScrollController();
  List<Sale> _all = const [];
  bool _loading = true;
  String? _error;
  String _filter = 'all';
  String _clientId = 'all';
  int _page = 1;
  static const int _pageSize = 20;
  final Set<String> _selected = {};

  @override
  void initState() {
    super.initState();
    _search.addListener(() => setState(() => _page = 1));
    _load();
  }

  @override
  void dispose() {
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final json = await widget.controller.api.getJson(
        'sale/list',
        query: {'page': '1', 'items': '1000'},
      );
      if (!mounted) return;
      final rows = financeSaleRows(json['result']);
      setState(() {
        _all = rows;
        _loading = false;
        _selected.clear();
        final total = _totalPages;
        if (_page > total) _page = total;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  List<Sale> get _filtered {
    var rows = _all;
    if (_filter != 'all') {
      rows = rows.where((sale) {
        final stage = _stageOf(sale);
        return switch (_filter) {
          'pending' => stage == _SaleStage.pending,
          'approved' => stage == _SaleStage.approved,
          'outbound' => stage == _SaleStage.outbound,
          'done' => stage == _SaleStage.done,
          'cancelled' => stage == _SaleStage.cancelled,
          _ => true,
        };
      }).toList();
    }
    if (_clientId != 'all') {
      rows = rows.where((sale) => sale.clientId == _clientId).toList();
    }
    final keyword = _search.text.trim().toLowerCase();
    if (keyword.isNotEmpty) {
      rows = rows
          .where(
            (sale) =>
                sale.displayNumber.toLowerCase().contains(keyword) ||
                sale.clientName.toLowerCase().contains(keyword),
          )
          .toList();
    }
    return rows;
  }

  int get _totalPages {
    final total = (_filtered.length / _pageSize).ceil();
    return total < 1 ? 1 : total;
  }

  List<Sale> get _pageRows {
    final rows = _filtered;
    final start = (_page - 1) * _pageSize;
    if (start >= rows.length) return const [];
    return rows.sublist(start, (start + _pageSize).clamp(0, rows.length));
  }

  double get _revenue => _all
      .where((sale) => !sale.isCancelled)
      .fold(0.0, (sum, sale) => sum + sale.totalAmount);

  double get _outstanding => _all
      .where((sale) => !sale.isCancelled)
      .fold(0.0, (sum, sale) => sum + sale.openAmount);

  int get _openOrders => _all
      .where(
        (sale) => !sale.isCancelled && _stageOf(sale) != _SaleStage.done,
      )
      .length;

  int _countFor(String key) {
    if (key == 'all') return _all.length;
    return _all.where((sale) {
      final stage = _stageOf(sale);
      return switch (key) {
        'pending' => stage == _SaleStage.pending,
        'approved' => stage == _SaleStage.approved,
        'outbound' => stage == _SaleStage.outbound,
        'done' => stage == _SaleStage.done,
        'cancelled' => stage == _SaleStage.cancelled,
        _ => true,
      };
    }).length;
  }

  Future<void> _create() async {
    final result = await showSaleCreateDialog(
      context,
      controller: widget.controller,
    );
    if (!mounted || result == null || !result.ok) return;
    _snack(result.message);
    await _load();
  }

  Future<void> _openDetail(Sale sale) async {
    final result = await showSaleDetailSheet(
      context,
      sale: sale,
      controller: widget.controller,
    );
    if (!mounted) return;
    if (result != null && result.ok) _snack(result.message);
    await _load();
  }

  Future<void> _quickDeliver(Sale sale) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('确认出库'),
        content: Text(
          '确认销售单 #${sale.displayNumber} 已发货？\n\n'
          '开单时已扣减库存，确认出库只更新物流状态，不重复扣库存。',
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
    if (confirmed != true || !mounted) return;
    final result = await widget.controller.confirmSaleDelivery(sale);
    if (!mounted) return;
    _snack(result.message, error: !result.ok);
    await _load();
  }

  Future<void> _registerPayment(Sale sale) async {
    final doc = ReceivableDoc(
      id: sale.id,
      docType: 'sale',
      number: sale.number,
      partyName: sale.clientName.isEmpty ? '散客' : sale.clientName,
      partyId: sale.clientId,
      date: sale.date,
      totalAmount: sale.totalAmount,
      paidAmount: sale.paidAmount,
      returnDeducted: sale.returnDeducted,
      outstanding: sale.openAmount,
      settledAmount: 0,
      settleable: sale.openAmount,
      receivableStatus: sale.receivableStatus,
      receiptStatus: sale.paymentStatus,
      settlementStatus: 'open',
      status: sale.status,
      note: sale.note,
    );
    final result = await showReceiptDialog(
      context,
      controller: widget.controller,
      doc: doc,
    );
    if (!mounted || result == null) return;
    _snack(result.message, error: !result.ok);
    if (result.ok) await _load();
  }

  Future<void> _delete(Sale sale) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除销售单'),
        content: Text(
          '确认删除销售单 #${sale.displayNumber}？'
          '删除后会同步回滚库存与应收，该操作不可撤销。',
        ),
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
      await widget.controller.api.deleteJson('sale/delete/${sale.id}');
      if (!mounted) return;
      _snack('销售单已删除');
      await _load();
    } on ApiException catch (e) {
      if (mounted) _snack(e.message, error: true);
    }
  }

  Future<void> _export() async {
    final source = _selected.isNotEmpty
        ? _all.where((sale) => _selected.contains(sale.id)).toList()
        : _filtered;
    if (source.isEmpty) {
      _snack('没有可导出的销售单', error: true);
      return;
    }
    final buffer = StringBuffer(
      '\uFEFF单号,客户,下单日期,明细行,金额,已收,退货抵扣,未结,状态\r\n',
    );
    for (final sale in source) {
      final row =
          '${csvCell(sale.displayNumber)},${csvCell(sale.clientName.isEmpty ? '散客' : sale.clientName)},'
          '${csvCell(formatDay(sale.date))},${sale.items.length},'
          '${sale.totalAmount.toStringAsFixed(2)},${sale.paidAmount.toStringAsFixed(2)},'
          '${sale.returnDeducted.toStringAsFixed(2)},${sale.openAmount.toStringAsFixed(2)},'
          '${csvCell(_stageOf(sale).label)}';
      // 统一 CRLF 行尾：表头与数据行统一使用 CRLF，部分表格软件会混排
      buffer.write('$row\r\n');
    }
    final dir = Directory(
      '${Platform.environment['USERPROFILE'] ?? '.'}\\Downloads',
    );
    await dir.create(recursive: true);
    final now = DateTime.now();
    final stamp =
        '${now.year}${now.month.toString().padLeft(2, '0')}'
        '${now.day.toString().padLeft(2, '0')}_'
        '${now.hour.toString().padLeft(2, '0')}'
        '${now.minute.toString().padLeft(2, '0')}'
        '${now.second.toString().padLeft(2, '0')}';
    final file = File('${dir.path}\\销售单_$stamp.csv');
    await file.writeAsString(buffer.toString());
    if (!mounted) return;
    _snack('已导出 ${source.length} 笔到 ${file.path}');
  }

  void _snack(String message, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        behavior: SnackBarBehavior.floating,
        width: 460,
        backgroundColor: error ? AppColors.danger : AppColors.ink,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final controller = widget.controller;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _stats(),
        const SizedBox(height: 12),
        Expanded(
          child: Container(
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: AppColors.border),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _titleBar(controller),
                _filterBar(controller),
                if (_loading)
                  const LinearProgressIndicator(
                    minHeight: 2,
                    color: AppColors.brand,
                    backgroundColor: AppColors.brandSoft,
                  )
                else
                  const SizedBox(height: 2),
                const Divider(height: 1),
                _header(),
                const Divider(height: 1),
                Expanded(child: _body()),
                const Divider(height: 1),
                _footer(),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _stats() {
    return Row(
      children: [
        Expanded(
          child: _StatCard(
            label: '销售额',
            value: formatMoney(_revenue),
            hint: '${_all.where((sale) => !sale.isCancelled).length} 张有效销售单',
            icon: Icons.trending_up_rounded,
            color: AppColors.brand,
            soft: AppColors.brandSoft,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _StatCard(
            label: '应收未收',
            value: formatMoney(_outstanding),
            hint: '未结金额合计',
            icon: Icons.request_quote_outlined,
            color: AppColors.danger,
            soft: AppColors.dangerSoft,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _StatCard(
            label: '进行中订单',
            value: '$_openOrders',
            hint: '未完成、未取消的单据',
            icon: Icons.outbox_outlined,
            color: AppColors.warning,
            soft: AppColors.warningSoft,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _StatCard(
            label: '已完成',
            value: '${_countFor('done')}',
            hint: '已出库且全款收回',
            icon: Icons.task_alt_rounded,
            color: AppColors.success,
            soft: AppColors.successSoft,
          ),
        ),
      ],
    );
  }

  Widget _titleBar(AppController controller) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 13, 18, 9),
      child: Row(
        children: [
          const Text('销售单', style: AppText.sectionTitle),
          const SizedBox(width: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
            decoration: BoxDecoration(
              color: AppColors.brandSoft,
              borderRadius: BorderRadius.circular(5),
            ),
            child: Text(
              '${_all.length} 笔',
              style: const TextStyle(
                fontSize: 10.5,
                color: AppColors.brand,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(width: 12),
          const Text(
            '开单、价格审核、出库确认、登记收款与导出',
            style: TextStyle(fontSize: 10.5, color: AppColors.faint),
          ),
          const Spacer(),
          OutlinedButton.icon(
            onPressed: _export,
            style: OutlinedButton.styleFrom(
              minimumSize: const Size(0, 34),
              padding: const EdgeInsets.symmetric(horizontal: 10),
            ),
            icon: const Icon(Icons.ios_share_rounded, size: 15),
            label: Text(
              _selected.isEmpty ? '导出 CSV' : '导出选中 (${_selected.length})',
              style: const TextStyle(fontSize: 10.5),
            ),
          ),
          const SizedBox(width: 8),
          if (!controller.canCreateSale)
            const Text(
              '当前账号没有销售开单权限',
              style: TextStyle(fontSize: 10.5, color: AppColors.muted),
            )
          else
            FilledButton.icon(
              onPressed: _create,
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 34),
                padding: const EdgeInsets.symmetric(horizontal: 12),
              ),
              icon: const Icon(Icons.add_rounded, size: 17),
              label: const Text('新增销售单'),
            ),
        ],
      ),
    );
  }

  Widget _filterBar(AppController controller) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 0, 18, 10),
      child: Row(
        children: [
          SizedBox(
            width: 205,
            height: 34,
            child: TextField(
              controller: _search,
              style: const TextStyle(fontSize: 12.5),
              decoration: const InputDecoration(
                hintText: '搜索单号 / 客户',
                prefixIcon: Icon(
                  Icons.search_rounded,
                  size: 17,
                  color: AppColors.faint,
                ),
                contentPadding: EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 8,
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          Container(
            height: 34,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(6),
              border: Border.all(color: AppColors.border),
            ),
            child: DropdownButtonHideUnderline(
              child: DropdownButton<String>(
                value: _clientId,
                isDense: true,
                style: const TextStyle(fontSize: 11.5, color: AppColors.ink2),
                items: [
                  const DropdownMenuItem(value: 'all', child: Text('全部客户')),
                  for (final client in controller.clients)
                    DropdownMenuItem(
                      value: client.id,
                      child: Text(
                        client.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
                onChanged: (value) {
                  if (value == null) return;
                  setState(() {
                    _clientId = value;
                    _page = 1;
                  });
                  _scrollTop();
                },
              ),
            ),
          ),
          const SizedBox(width: 9),
          _FilterChip(
            label: '全部',
            count: _countFor('all'),
            selected: _filter == 'all',
            onTap: () => _filterTo('all'),
          ),
          const SizedBox(width: 5),
          _FilterChip(
            label: '待审核',
            count: _countFor('pending'),
            selected: _filter == 'pending',
            onTap: () => _filterTo('pending'),
          ),
          const SizedBox(width: 5),
          _FilterChip(
            label: '已审核',
            count: _countFor('approved'),
            selected: _filter == 'approved',
            onTap: () => _filterTo('approved'),
          ),
          const SizedBox(width: 5),
          _FilterChip(
            label: '已出库',
            count: _countFor('outbound'),
            selected: _filter == 'outbound',
            onTap: () => _filterTo('outbound'),
          ),
          const SizedBox(width: 5),
          _FilterChip(
            label: '已完成',
            count: _countFor('done'),
            selected: _filter == 'done',
            onTap: () => _filterTo('done'),
          ),
          const SizedBox(width: 5),
          _FilterChip(
            label: '已取消',
            count: _countFor('cancelled'),
            selected: _filter == 'cancelled',
            onTap: () => _filterTo('cancelled'),
          ),
          const Spacer(),
          _Pager(
            page: _page,
            totalPages: _totalPages,
            size: _pageSize,
            onPrev: () {
              setState(() => _page--);
              _scrollTop();
            },
            onNext: () {
              setState(() => _page++);
              _scrollTop();
            },
          ),
        ],
      ),
    );
  }

  void _filterTo(String key) {
    setState(() {
      _filter = key;
      _page = 1;
    });
    _scrollTop();
  }

  Widget _header() {
    final pageRows = _pageRows;
    final allSelected =
        pageRows.isNotEmpty && pageRows.every((sale) => _selected.contains(sale.id));
    return Container(
      height: 38,
      color: AppColors.surfaceAlt,
      padding: const EdgeInsets.only(left: 10, right: 10),
      child: Row(
        children: [
          SizedBox(
            width: 34,
            child: Checkbox(
              value: allSelected,
              tristate: false,
              visualDensity: VisualDensity.compact,
              materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
              onChanged: (value) {
                setState(() {
                  if (value == true) {
                    for (final sale in pageRows) {
                      _selected.add(sale.id);
                    }
                  } else {
                    for (final sale in pageRows) {
                      _selected.remove(sale.id);
                    }
                  }
                });
              },
            ),
          ),
          const Expanded(flex: 2, child: Text('单号', style: _headerStyle)),
          const Expanded(flex: 3, child: Text('客户', style: _headerStyle)),
          const Expanded(flex: 2, child: Text('下单日期', style: _headerStyle)),
          const Expanded(
            flex: 2,
            child: Text('金额', textAlign: TextAlign.right, style: _headerStyle),
          ),
          const Expanded(
            flex: 2,
            child: Text('已收', textAlign: TextAlign.right, style: _headerStyle),
          ),
          const Expanded(
            flex: 2,
            child: Text('未结', textAlign: TextAlign.right, style: _headerStyle),
          ),
          const Expanded(
            flex: 2,
            child: Text('状态', textAlign: TextAlign.center, style: _headerStyle),
          ),
          const Expanded(
            flex: 3,
            child: Text('操作', textAlign: TextAlign.right, style: _headerStyle),
          ),
        ],
      ),
    );
  }

  Widget _body() {
    if (_loading && _all.isEmpty) {
      return const _EmptyBody(loading: true, text: '正在加载销售单');
    }
    if (_error != null) {
      return _EmptyBody(loading: false, text: _error!);
    }
    final rows = _pageRows;
    if (rows.isEmpty) {
      return _EmptyBody(
        loading: false,
        text: _search.text.isNotEmpty || _filter != 'all'
            ? '当前筛选下没有销售单'
            : '暂无销售单，点击右上角新增',
      );
    }
    return Scrollbar(
      controller: _scroll,
      thumbVisibility: true,
      child: ListView.builder(
        controller: _scroll,
        itemExtent: 52,
        itemCount: rows.length,
        itemBuilder: (context, index) {
          final sale = rows[index];
          final stage = _stageOf(sale);
          final canAudit = widget.controller.canAction('approve');
          return Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: () => _openDetail(sale),
              hoverColor: const Color(0xFFF4F8FF),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10),
                decoration: const BoxDecoration(
                  border: Border(
                    bottom: BorderSide(color: AppColors.borderSoft),
                  ),
                ),
                child: Row(
                  children: [
                    SizedBox(
                      width: 34,
                      child: Checkbox(
                        value: _selected.contains(sale.id),
                        visualDensity: VisualDensity.compact,
                        materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        onChanged: (value) {
                          setState(() {
                            if (value == true) {
                              _selected.add(sale.id);
                            } else {
                              _selected.remove(sale.id);
                            }
                          });
                        },
                      ),
                    ),
                    Expanded(
                      flex: 2,
                      child: Text(
                        '#${sale.displayNumber}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppText.mono.copyWith(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    Expanded(
                      flex: 3,
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            sale.clientName.isEmpty ? '散客' : sale.clientName,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 11.5),
                          ),
                          Text(
                            '${sale.items.length} 条明细',
                            style: const TextStyle(
                              fontSize: 9,
                              color: AppColors.faint,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Expanded(
                      flex: 2,
                      child: Text(
                        formatDay(sale.date),
                        style: AppText.number.copyWith(
                          fontSize: 10,
                          color: AppColors.muted,
                        ),
                      ),
                    ),
                    Expanded(
                      flex: 2,
                      child: Text(
                        formatMoney(sale.totalAmount),
                        textAlign: TextAlign.right,
                        style: AppText.number.copyWith(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    Expanded(
                      flex: 2,
                      child: Text(
                        formatMoney(sale.paidAmount),
                        textAlign: TextAlign.right,
                        style: AppText.number.copyWith(
                          fontSize: 10,
                          color: AppColors.muted,
                        ),
                      ),
                    ),
                    Expanded(
                      flex: 2,
                      child: Text(
                        formatMoney(sale.openAmount),
                        textAlign: TextAlign.right,
                        style: AppText.number.copyWith(
                          fontSize: 10,
                          color: sale.openAmount > 0
                              ? AppColors.danger
                              : AppColors.success,
                        ),
                      ),
                    ),
                    Expanded(
                      flex: 2,
                      child: Align(
                        alignment: Alignment.center,
                        child: _StatusPill(
                          text: stage.label,
                          color: stage.color,
                          background: stage.soft,
                        ),
                      ),
                    ),
                    Expanded(
                      flex: 3,
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          if (sale.openAmount > 0.005 && !sale.isCancelled)
                            _TextAction(
                              label: '收款',
                              color: AppColors.success,
                              onTap: () => _registerPayment(sale),
                            )
                          else if (sale.needsPriceAudit && canAudit)
                            _TextAction(
                              label: '审价',
                              color: AppColors.brand,
                              onTap: () => _openDetail(sale),
                            )
                          else if (sale.needsDelivery)
                            _TextAction(
                              label: '出库',
                              color: AppColors.warning,
                              onTap: () => _quickDeliver(sale),
                            ),
                          const SizedBox(width: 4),
                          if (!sale.isCancelled)
                            _TextAction(
                              label: '删除',
                              color: AppColors.danger,
                              onTap: () => _delete(sale),
                            ),
                          const SizedBox(width: 2),
                          _IconAction(
                            tooltip: '查看详情',
                            icon: Icons.chevron_right_rounded,
                            onTap: () => _openDetail(sale),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _footer() {
    final rows = _filtered;
    final total = rows.fold(0.0, (sum, sale) => sum + sale.totalAmount);
    final open = rows.fold(0.0, (sum, sale) => sum + sale.openAmount);
    return Container(
      height: 36,
      padding: const EdgeInsets.symmetric(horizontal: 18),
      child: Row(
        children: [
          Text(
            '当前筛选 ${rows.length} 笔 · 合计 ${formatMoney(total)} · '
            '未结 ${formatMoney(open)}',
            style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
          ),
          const Spacer(),
          const Text(
            '开单即扣库存；价格审核通过后才可出库，应收由财务核销',
            style: TextStyle(fontSize: 10, color: AppColors.faint),
          ),
        ],
      ),
    );
  }

  void _scrollTop() {
    if (_scroll.hasClients) {
      _scroll.animateTo(
        0,
        duration: const Duration(milliseconds: 180),
        curve: Curves.easeOut,
      );
    }
  }
}

List<Sale> financeSaleRows(Object? raw) {
  final items = raw is List
      ? raw
      : raw is Map && raw['result'] is List
      ? raw['result'] as List
      : const [];
  return items
      .whereType<Map>()
      .map((item) => Sale.fromJson(item.cast<String, dynamic>()))
      .toList();
}

class _StatCard extends StatelessWidget {
  const _StatCard({
    required this.label,
    required this.value,
    required this.hint,
    required this.icon,
    required this.color,
    required this.soft,
  });

  final String label;
  final String value;
  final String hint;
  final IconData icon;
  final Color color;
  final Color soft;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 86,
      padding: const EdgeInsets.fromLTRB(15, 13, 15, 12),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: const TextStyle(
                    fontSize: 11.5,
                    color: AppColors.muted,
                  ),
                ),
                const SizedBox(height: 4),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    value,
                    style: const TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w700,
                      color: AppColors.ink,
                      height: 1.1,
                    ),
                  ),
                ),
                const Spacer(),
                Text(
                  hint,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 10, color: AppColors.faint),
                ),
              ],
            ),
          ),
          Container(
            width: 32,
            height: 32,
            decoration: BoxDecoration(
              color: soft,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Icon(icon, size: 17, color: color),
          ),
        ],
      ),
    );
  }
}

class _FilterChip extends StatelessWidget {
  const _FilterChip({
    required this.label,
    required this.selected,
    required this.onTap,
    this.count,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final int? count;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: selected ? AppColors.brand : AppColors.surfaceAlt,
      borderRadius: BorderRadius.circular(6),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(6),
        child: Container(
          height: 30,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          alignment: Alignment.center,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(6),
            border: Border.all(
              color: selected ? AppColors.brand : AppColors.border,
            ),
          ),
          child: Text(
            count == null ? label : '$label $count',
            style: TextStyle(
              fontSize: 10.5,
              color: selected ? Colors.white : AppColors.ink2,
              fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
            ),
          ),
        ),
      ),
    );
  }
}

const _headerStyle = TextStyle(
  fontSize: 11,
  color: AppColors.muted,
  fontWeight: FontWeight.w600,
);

class _StatusPill extends StatelessWidget {
  const _StatusPill({
    required this.text,
    required this.color,
    required this.background,
  });

  final String text;
  final Color color;
  final Color background;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(5),
      ),
      child: Text(
        text,
        style: TextStyle(
          fontSize: 9.5,
          color: color,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

class _TextAction extends StatelessWidget {
  const _TextAction({
    required this.label,
    required this.color,
    required this.onTap,
  });

  final String label;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: color.withValues(alpha: 0.08),
      borderRadius: BorderRadius.circular(5),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(5),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
          child: Text(
            label,
            style: TextStyle(
              fontSize: 9.5,
              color: color,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ),
    );
  }
}

class _IconAction extends StatelessWidget {
  const _IconAction({
    required this.tooltip,
    required this.icon,
    required this.onTap,
  });

  final String tooltip;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: tooltip,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(5),
        child: SizedBox(
          width: 26,
          height: 28,
          child: Icon(icon, size: 17, color: AppColors.faint),
        ),
      ),
    );
  }
}

class _Pager extends StatelessWidget {
  const _Pager({
    required this.page,
    required this.totalPages,
    required this.size,
    required this.onPrev,
    required this.onNext,
  });

  final int page;
  final int totalPages;
  final int size;
  final VoidCallback onPrev;
  final VoidCallback onNext;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          '$page / $totalPages',
          style: const TextStyle(
            fontSize: 10.5,
            color: AppColors.ink2,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(width: 8),
        _PageButton(
          icon: Icons.chevron_left_rounded,
          onTap: page > 1 ? onPrev : null,
        ),
        const SizedBox(width: 4),
        _PageButton(
          icon: Icons.chevron_right_rounded,
          onTap: page < totalPages ? onNext : null,
        ),
      ],
    );
  }
}

class _PageButton extends StatelessWidget {
  const _PageButton({required this.icon, this.onTap});

  final IconData icon;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: onTap == null ? AppColors.surfaceAlt : AppColors.surface,
      borderRadius: BorderRadius.circular(5),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(5),
        child: Container(
          width: 30,
          height: 28,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(5),
            border: Border.all(color: AppColors.border),
          ),
          child: Icon(
            icon,
            size: 17,
            color: onTap == null ? AppColors.faint : AppColors.ink2,
          ),
        ),
      ),
    );
  }
}

class _EmptyBody extends StatelessWidget {
  const _EmptyBody({required this.loading, required this.text});

  final bool loading;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (loading)
            const SizedBox(
              width: 20,
              height: 20,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: AppColors.brand,
              ),
            )
          else
            const Icon(Icons.inbox_outlined, size: 28, color: AppColors.faint),
          const SizedBox(height: 9),
          Text(
            loading ? '正在加载…' : text,
            style: const TextStyle(fontSize: 12, color: AppColors.muted),
          ),
        ],
      ),
    );
  }
}
