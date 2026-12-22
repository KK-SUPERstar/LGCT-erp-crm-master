import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'finance_audit_views.dart';
import 'finance_detail_sheet.dart';
import 'finance_payment_dialog.dart';
import 'finance_pricing_views.dart';
import 'finance_reports_views.dart';
import 'format.dart';
import 'invoice_create_view.dart';
import 'models.dart';
import 'theme.dart';

enum _FinanceTab { receivable, payable, cash }

enum _FinanceSection {
  ledger,
  invoiceCreate,
  saleAudit,
  purchaseAudit,
  quoteAudit,
  salesReturn,
  productAudit,
  pricing,
  reports,
  search,
}

class FinanceView extends StatefulWidget {
  const FinanceView({super.key, required this.controller});

  final AppController controller;

  @override
  State<FinanceView> createState() => _FinanceViewState();
}

class _FinanceViewState extends State<FinanceView> {
  final TextEditingController _search = TextEditingController();
  _FinanceTab _tab = _FinanceTab.receivable;
  _FinanceSection _section = _FinanceSection.ledger;
  String _filter = 'all';
  int _page = 1;
  int _size = 10;
  String _query = '';
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _search.addListener(_onSearch);
  }

  void _onSearch() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 250), () {
      if (!mounted) return;
      setState(() {
        _query = _search.text.trim();
        _page = 1;
      });
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.removeListener(_onSearch);
    _search.dispose();
    super.dispose();
  }

  void _switchTab(_FinanceTab tab) {
    if (_tab == tab) return;
    setState(() {
      _tab = tab;
      _filter = 'all';
      _page = 1;
      _search.clear();
      _query = '';
    });
  }

  void _switchFilter(String value) {
    if (_filter == value) return;
    setState(() {
      _filter = value;
      _page = 1;
    });
  }

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(width: 176, child: _sectionNav()),
        const SizedBox(width: 10),
        Expanded(
          child: _section == _FinanceSection.ledger
              ? _ledgerBody()
              : _featureBody(),
        ),
      ],
    );
  }

  Widget _sectionNav() {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      padding: const EdgeInsets.fromLTRB(9, 11, 9, 8),
      child: Scrollbar(
        thumbVisibility: false,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Padding(
                padding: EdgeInsets.fromLTRB(7, 2, 7, 2),
                child: Row(
                  children: [
                    Icon(
                      Icons.account_balance_wallet_outlined,
                      size: 18,
                      color: AppColors.brand,
                    ),
                    SizedBox(width: 7),
                    Text(
                      '财务中心',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: AppColors.ink,
                        letterSpacing: -0.2,
                      ),
                    ),
                  ],
                ),
              ),
              const Padding(
                padding: EdgeInsets.fromLTRB(7, 2, 7, 9),
                child: Text(
                  '台账 · 开票 · 审核 · 报表',
                  style: TextStyle(fontSize: 9.5, color: AppColors.faint),
                ),
              ),
              _navGroup('资金台账'),
              _navItem(
                _FinanceSection.ledger,
                Icons.receipt_long_outlined,
                '应收 / 应付 / 现金',
              ),
              _navGroup('开票管理'),
              _navItem(
                _FinanceSection.invoiceCreate,
                Icons.post_add_rounded,
                '新建发票',
              ),
              _navGroup('审核队列'),
              _navItem(
                _FinanceSection.saleAudit,
                Icons.fact_check_outlined,
                '销售审核',
              ),
              _navItem(
                _FinanceSection.purchaseAudit,
                Icons.shopping_cart_outlined,
                '采购审核',
              ),
              _navItem(
                _FinanceSection.quoteAudit,
                Icons.request_quote_outlined,
                '客户报价',
              ),
              _navItem(
                _FinanceSection.salesReturn,
                Icons.assignment_return_outlined,
                '销售退货',
              ),
              _navItem(
                _FinanceSection.productAudit,
                Icons.price_change_outlined,
                '商品改价',
              ),
              _navGroup('价格与报表'),
              _navItem(_FinanceSection.pricing, Icons.sell_outlined, '定价 / 调价'),
              _navItem(
                _FinanceSection.reports,
                Icons.assessment_outlined,
                '财务报表',
              ),
              _navItem(
                _FinanceSection.search,
                Icons.manage_search_rounded,
                '财务搜索',
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _navGroup(String label) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(7, 9, 7, 5),
      child: Text(
        label,
        style: const TextStyle(
          fontSize: 9.5,
          color: AppColors.faint,
          fontWeight: FontWeight.w600,
          letterSpacing: 0.3,
        ),
      ),
    );
  }

  Widget _navItem(_FinanceSection section, IconData icon, String label) {
    final selected = _section == section;
    return Padding(
      padding: const EdgeInsets.only(bottom: 2),
      child: Material(
        color: selected ? AppColors.brandSoft : Colors.transparent,
        borderRadius: BorderRadius.circular(7),
        child: InkWell(
          borderRadius: BorderRadius.circular(7),
          onTap: () {
            if (_section == section) return;
            setState(() => _section = section);
          },
          child: Container(
            height: 35,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(7),
              border: Border(
                left: BorderSide(
                  color: selected ? AppColors.brand : Colors.transparent,
                  width: 3,
                ),
              ),
            ),
            child: Row(
              children: [
                Icon(
                  icon,
                  size: 15,
                  color: selected ? AppColors.brand : AppColors.muted,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    label,
                    style: TextStyle(
                      fontSize: 11.5,
                      color: selected ? AppColors.brand : AppColors.ink2,
                      fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _featureBody() {
    return switch (_section) {
      _FinanceSection.invoiceCreate => InvoiceCreateView(
        controller: widget.controller,
        onDone: () => setState(() => _section = _FinanceSection.ledger),
      ),
      _FinanceSection.saleAudit => FinanceSaleAuditView(
        controller: widget.controller,
      ),
      _FinanceSection.purchaseAudit => FinancePurchaseAuditView(
        controller: widget.controller,
      ),
      _FinanceSection.quoteAudit => FinanceQuoteAuditView(
        controller: widget.controller,
      ),
      _FinanceSection.salesReturn => FinanceSalesReturnView(
        controller: widget.controller,
      ),
      _FinanceSection.productAudit => FinanceProductAuditView(
        controller: widget.controller,
      ),
      _FinanceSection.pricing => FinancePricingView(
        controller: widget.controller,
      ),
      _FinanceSection.reports => FinanceReportsView(
        controller: widget.controller,
      ),
      _FinanceSection.search => FinanceSearchView(
        controller: widget.controller,
      ),
      _FinanceSection.ledger => const SizedBox.shrink(),
    };
  }

  Widget _ledgerBody() {
    final controller = widget.controller;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _stats(controller),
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
                _header(controller),
                _tabs(controller),
                _filterBar(controller),
                if (controller.financeLoading)
                  const SizedBox(
                    height: 2,
                    child: LinearProgressIndicator(
                      minHeight: 2,
                      color: AppColors.brand,
                      backgroundColor: AppColors.brandSoft,
                    ),
                  )
                else
                  const SizedBox(height: 2),
                const Divider(height: 1),
                Expanded(child: _body(controller)),
                const Divider(height: 1),
                _footer(),
              ],
            ),
          ),
        ),
      ],
    );
  }

  double get _receivableOpen => widget.controller.receivables.fold(
    0,
    (sum, doc) => sum + doc.outstanding,
  );

  double get _payableOpen =>
      widget.controller.payables.fold(0, (sum, doc) => sum + doc.outstanding);

  Widget _stats(AppController controller) {
    final stats = controller.financeStats;
    return Row(
      children: [
        Expanded(
          child: _FinanceStat(
            label: '应收未收',
            value: formatMoney(_receivableOpen),
            hint: '${formatInt(controller.receivables.length)} 张未收单据',
            icon: Icons.request_quote_outlined,
            color: AppColors.brand,
            soft: AppColors.brandSoft,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _FinanceStat(
            label: '应付未付',
            value: formatMoney(_payableOpen),
            hint: '${formatInt(controller.payables.length)} 张已入库采购',
            icon: Icons.receipt_long_outlined,
            color: AppColors.danger,
            soft: AppColors.dangerSoft,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _FinanceStat(
            label: '现金余额',
            value: formatMoney(stats.cash),
            hint: '累计收款减付款及费用',
            icon: Icons.account_balance_wallet_outlined,
            color: const Color(0xFF7C3AED),
            soft: const Color(0xFFF1EBFF),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _FinanceStat(
            label: '累计净利润',
            value: formatMoney(stats.netProfit),
            hint: '销售毛利 + 其他收入 - 费用',
            icon: Icons.ssid_chart_rounded,
            color: stats.netProfit >= 0 ? AppColors.success : AppColors.danger,
            soft: stats.netProfit >= 0
                ? AppColors.successSoft
                : AppColors.dangerSoft,
          ),
        ),
      ],
    );
  }

  Widget _header(AppController controller) {
    final (title, count, hint) = switch (_tab) {
      _FinanceTab.receivable => (
        '应收台账',
        controller.receivables.length,
        '销售单与发票的未收余额，确认应收后即可登记收款',
      ),
      _FinanceTab.payable => (
        '应付台账',
        controller.payables.length,
        '已入库采购单的未付余额，登记付款后自动回冲',
      ),
      _FinanceTab.cash => (
        '现金流水',
        controller.financeStats.cashFlow.length,
        '按日汇总收款流入与付款流出，最多展示近 90 天',
      ),
    };
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 13, 18, 8),
      child: Row(
        children: [
          Text(title, style: AppText.sectionTitle),
          const SizedBox(width: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
            decoration: BoxDecoration(
              color: AppColors.brandSoft,
              borderRadius: BorderRadius.circular(5),
            ),
            child: Text(
              '$count 笔',
              style: const TextStyle(
                fontSize: 10.5,
                color: AppColors.brand,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              hint,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ),
          Text(
            '净资产 ${formatMoney(controller.financeStats.assetsTotal - _payableOpen)}',
            style: const TextStyle(
              fontSize: 10.5,
              color: AppColors.muted,
              fontWeight: FontWeight.w500,
            ),
          ),
        ],
      ),
    );
  }

  Widget _tabs(AppController controller) {
    int countOf(_FinanceTab tab) => switch (tab) {
      _FinanceTab.receivable => controller.receivables.length,
      _FinanceTab.payable => controller.payables.length,
      _FinanceTab.cash => controller.financeStats.cashFlow.length,
    };
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 0, 18, 8),
      child: Row(
        children: [
          for (final tab in _FinanceTab.values) ...[
            _TabItem(
              label: switch (tab) {
                _FinanceTab.receivable => '应收台账',
                _FinanceTab.payable => '应付台账',
                _FinanceTab.cash => '现金流水',
              },
              count: countOf(tab),
              selected: _tab == tab,
              onTap: () => _switchTab(tab),
            ),
            const SizedBox(width: 4),
          ],
        ],
      ),
    );
  }

  Widget _filterBar(AppController controller) {
    final filters = switch (_tab) {
      _FinanceTab.receivable => const [
        ('all', '全部'),
        ('confirm', '待确认'),
        ('open', '待收款'),
        ('partial', '部分收款'),
      ],
      _FinanceTab.payable => const [
        ('all', '全部'),
        ('partial', '部分付款'),
        ('open', '未付款'),
      ],
      _FinanceTab.cash => const [
        ('all', '全部'),
        ('inflow', '净流入'),
        ('outflow', '净流出'),
      ],
    };
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 0, 18, 10),
      child: Row(
        children: [
          SizedBox(
            width: 230,
            height: 34,
            child: TextField(
              controller: _search,
              style: const TextStyle(fontSize: 12.5),
              decoration: InputDecoration(
                hintText: switch (_tab) {
                  _FinanceTab.receivable => '搜索单号或客户',
                  _FinanceTab.payable => '搜索单号或供应商',
                  _FinanceTab.cash => '搜索日期，如 2026-11',
                },
                prefixIcon: const Icon(
                  Icons.search_rounded,
                  size: 17,
                  color: AppColors.faint,
                ),
                contentPadding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 8,
                ),
              ),
            ),
          ),
          const SizedBox(width: 10),
          for (final item in filters) ...[
            _FinanceChip(
              label: item.$2,
              selected: _filter == item.$1,
              onTap: () => _switchFilter(item.$1),
            ),
            const SizedBox(width: 6),
          ],
          const Spacer(),
          _LocalPager(
            page: _page,
            totalPages: _totalPages,
            size: _size,
            onPrev: () => setState(() => _page--),
            onNext: () => setState(() => _page++),
            onSize: (size) => setState(() {
              _size = size;
              _page = 1;
            }),
          ),
        ],
      ),
    );
  }

  Widget _body(AppController controller) {
    final (headers, rows, empty) = _tableData(controller);
    if (controller.financeLoading && rows.isEmpty) {
      return const _EmptyFinance(loading: true, text: '正在加载财务台账');
    }
    if (rows.isEmpty) {
      return _EmptyFinance(
        loading: false,
        text: _query.isEmpty ? empty : '当前搜索没有匹配记录',
      );
    }
    return Column(
      children: [
        headers,
        const Divider(height: 1),
        Expanded(
          child: ListView.separated(
            itemCount: rows.length,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.borderSoft),
            itemBuilder: (context, index) => rows[index],
          ),
        ),
      ],
    );
  }

  int get _totalPages {
    final count = _filteredCount;
    final pages = count <= 0 ? 1 : (count / _size).ceil();
    return pages < 1 ? 1 : pages;
  }

  int get _filteredCount => _currentRows.length;

  List<Object> get _currentRows {
    final controller = widget.controller;
    final q = _query.toLowerCase();
    switch (_tab) {
      case _FinanceTab.receivable:
        return controller.receivables.where((doc) {
          final matchFilter = switch (_filter) {
            'confirm' => doc.needsConfirm,
            'open' => doc.outstanding > 0.005,
            'partial' => doc.partiallyPaid,
            _ => true,
          };
          final matchQuery =
              q.isEmpty ||
              doc.displayNumber.toLowerCase().contains(q) ||
              doc.partyName.toLowerCase().contains(q) ||
              doc.docType.toLowerCase().contains(q);
          return matchFilter && matchQuery;
        }).toList();
      case _FinanceTab.payable:
        return controller.payables.where((doc) {
          final matchFilter = switch (_filter) {
            'partial' => doc.partiallyPaid,
            'open' => !doc.partiallyPaid,
            _ => true,
          };
          final matchQuery =
              q.isEmpty ||
              doc.displayNumber.toLowerCase().contains(q) ||
              doc.supplierName.toLowerCase().contains(q);
          return matchFilter && matchQuery;
        }).toList();
      case _FinanceTab.cash:
        return controller.financeStats.cashFlow.where((day) {
          final matchFilter = switch (_filter) {
            'inflow' => day.net > 0.005,
            'outflow' => day.net < -0.005,
            _ => true,
          };
          final matchQuery = q.isEmpty || day.date.contains(q);
          return matchFilter && matchQuery;
        }).toList();
    }
  }

  (Widget, List<Widget>, String) _tableData(AppController controller) {
    final all = _currentRows;
    final start = (_page - 1) * _size;
    final paged = all.skip(start).take(_size).toList();
    switch (_tab) {
      case _FinanceTab.receivable:
        final rows = paged
            .whereType<ReceivableDoc>()
            .map(
              (doc) => _ReceivableRow(
                doc: doc,
                onTap: () => _openReceivable(doc),
                onConfirm: () => _confirmReceivable(doc),
                onReceipt: () => _openReceipt(doc),
              ),
            )
            .toList();
        return (const _ReceivableHeader(), rows, '暂无未收应收，销售单与发票都已结清');
      case _FinanceTab.payable:
        final rows = paged
            .whereType<PayableDoc>()
            .map(
              (doc) => _PayableRow(
                doc: doc,
                onTap: () => _openPayable(doc),
                onPay: () => _openPayment(doc),
              ),
            )
            .toList();
        return (const _PayableHeader(), rows, '暂无未付应付，已入库采购单都已结清');
      case _FinanceTab.cash:
        final rows = paged
            .whereType<CashFlowDay>()
            .map((day) => _CashRow(day: day))
            .toList();
        return (const _CashHeader(), rows, '暂无收付款流水，登记收款或付款后会出现在这里');
    }
  }

  Widget _footer() {
    return Container(
      height: 38,
      padding: const EdgeInsets.symmetric(horizontal: 18),
      alignment: Alignment.centerLeft,
      child: Row(
        children: [
          const Icon(
            Icons.verified_user_outlined,
            size: 13,
            color: AppColors.faint,
          ),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              _tab == _FinanceTab.cash
                  ? '现金流水按日汇总，来自实际收款与付款记录'
                  : '金额由销售 / 采购单据实时计算；登记收付款会自动核销，避免账实不符',
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ),
          Text(
            '总资产 ${formatMoney(widget.controller.financeStats.assetsTotal)}',
            style: const TextStyle(
              fontSize: 10.5,
              color: AppColors.muted,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _confirmReceivable(ReceivableDoc doc) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('确认应收'),
        content: Text(
          '确认 ${doc.isInvoice ? '发票' : '销售单'} #${doc.displayNumber} '
          '的应收为 ${formatMoney(doc.outstanding)}？\n\n'
          '确认后才能登记收款。',
          style: const TextStyle(height: 1.6),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('确认应收'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    final result = await widget.controller.confirmReceivable(
      doc,
      status: 'confirmed',
    );
    if (!mounted) return;
    _toast(result);
  }

  Future<void> _openReceivable(ReceivableDoc doc) async {
    final result = await showFinanceDetailSheet(
      context,
      controller: widget.controller,
      receivable: doc,
    );
    if (!mounted || result == null) return;
    if (!result.ok) {
      _toast(result);
      return;
    }
    _toast(result);
  }

  Future<void> _openPayable(PayableDoc doc) async {
    final result = await showFinanceDetailSheet(
      context,
      controller: widget.controller,
      payable: doc,
    );
    if (!mounted || result == null) return;
    _toast(result);
  }

  Future<void> _openReceipt(ReceivableDoc doc) async {
    final result = await showReceiptDialog(
      context,
      controller: widget.controller,
      doc: doc,
    );
    if (!mounted || result == null) return;
    _toast(result);
  }

  Future<void> _openPayment(PayableDoc doc) async {
    final result = await showPaymentDialog(
      context,
      controller: widget.controller,
      doc: doc,
    );
    if (!mounted || result == null) return;
    _toast(result);
  }

  void _toast(MutationResult result) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(result.message),
        behavior: SnackBarBehavior.floating,
        width: 440,
        backgroundColor: result.ok ? AppColors.ink : AppColors.danger,
      ),
    );
  }
}

class _FinanceStat extends StatelessWidget {
  const _FinanceStat({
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

class _TabItem extends StatelessWidget {
  const _TabItem({
    required this.label,
    required this.count,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final int count;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: selected ? AppColors.brandSoft : Colors.transparent,
      borderRadius: BorderRadius.circular(6),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(6),
        child: Container(
          height: 32,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: Row(
            children: [
              Text(
                label,
                style: TextStyle(
                  fontSize: 12,
                  color: selected ? AppColors.brand : AppColors.ink2,
                  fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                ),
              ),
              const SizedBox(width: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                decoration: BoxDecoration(
                  color: selected ? AppColors.brand : AppColors.surfaceAlt,
                  borderRadius: BorderRadius.circular(4),
                ),
                child: Text(
                  '$count',
                  style: TextStyle(
                    fontSize: 9,
                    color: selected ? Colors.white : AppColors.faint,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _FinanceChip extends StatelessWidget {
  const _FinanceChip({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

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
          padding: const EdgeInsets.symmetric(horizontal: 10),
          alignment: Alignment.center,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(6),
            border: Border.all(
              color: selected ? AppColors.brand : AppColors.border,
            ),
          ),
          child: Text(
            label,
            style: TextStyle(
              fontSize: 11,
              color: selected ? Colors.white : AppColors.ink2,
              fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
            ),
          ),
        ),
      ),
    );
  }
}

class _ReceivableHeader extends StatelessWidget {
  const _ReceivableHeader();

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 38,
      color: AppColors.surfaceAlt,
      padding: const EdgeInsets.only(left: 18),
      child: const Row(
        children: [
          SizedBox(width: 90, child: Text('单号', style: _header)),
          SizedBox(width: 54, child: Text('类型', style: _header)),
          Expanded(child: Text('客户', style: _header)),
          SizedBox(width: 90, child: Text('下单日期', style: _header)),
          SizedBox(
            width: 100,
            child: Text('金额', textAlign: TextAlign.right, style: _header),
          ),
          SizedBox(
            width: 90,
            child: Text('已收', textAlign: TextAlign.right, style: _header),
          ),
          SizedBox(
            width: 96,
            child: Text('未收', textAlign: TextAlign.right, style: _header),
          ),
          SizedBox(
            width: 74,
            child: Text('应收确认', textAlign: TextAlign.center, style: _header),
          ),
          SizedBox(
            width: 84,
            child: Text('操作', textAlign: TextAlign.right, style: _header),
          ),
        ],
      ),
    );
  }
}

class _PayableHeader extends StatelessWidget {
  const _PayableHeader();

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 38,
      color: AppColors.surfaceAlt,
      padding: const EdgeInsets.only(left: 18),
      child: const Row(
        children: [
          SizedBox(width: 96, child: Text('单号', style: _header)),
          Expanded(child: Text('供应商', style: _header)),
          SizedBox(width: 92, child: Text('收货日期', style: _header)),
          SizedBox(
            width: 106,
            child: Text('采购金额', textAlign: TextAlign.right, style: _header),
          ),
          SizedBox(
            width: 100,
            child: Text('已付', textAlign: TextAlign.right, style: _header),
          ),
          SizedBox(
            width: 100,
            child: Text('未付', textAlign: TextAlign.right, style: _header),
          ),
          SizedBox(
            width: 82,
            child: Text('付款状态', textAlign: TextAlign.center, style: _header),
          ),
          SizedBox(
            width: 88,
            child: Text('操作', textAlign: TextAlign.right, style: _header),
          ),
        ],
      ),
    );
  }
}

class _CashHeader extends StatelessWidget {
  const _CashHeader();

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 38,
      color: AppColors.surfaceAlt,
      padding: const EdgeInsets.only(left: 18),
      child: const Row(
        children: [
          SizedBox(width: 140, child: Text('日期', style: _header)),
          SizedBox(
            width: 150,
            child: Text('收款流入', textAlign: TextAlign.right, style: _header),
          ),
          SizedBox(
            width: 150,
            child: Text('付款流出', textAlign: TextAlign.right, style: _header),
          ),
          SizedBox(
            width: 150,
            child: Text('净现金流', textAlign: TextAlign.right, style: _header),
          ),
          Expanded(child: Text('说明', style: _header)),
        ],
      ),
    );
  }
}

const _header = TextStyle(
  fontSize: 11,
  color: AppColors.muted,
  fontWeight: FontWeight.w600,
);

class _ReceivableRow extends StatelessWidget {
  const _ReceivableRow({
    required this.doc,
    required this.onTap,
    required this.onConfirm,
    required this.onReceipt,
  });

  final ReceivableDoc doc;
  final VoidCallback onTap;
  final VoidCallback onConfirm;
  final VoidCallback onReceipt;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        hoverColor: const Color(0xFFF4F8FF),
        child: SizedBox(
          height: 52,
          child: Padding(
            padding: const EdgeInsets.only(left: 18, right: 10),
            child: Row(
              children: [
                SizedBox(
                  width: 90,
                  child: Text(
                    '#${doc.displayNumber}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppText.mono.copyWith(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w600,
                      color: AppColors.ink,
                    ),
                  ),
                ),
                SizedBox(
                  width: 54,
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: _MiniPill(
                      text: doc.isInvoice ? '发票' : '销售',
                      color: doc.isInvoice
                          ? const Color(0xFF7C3AED)
                          : AppColors.brand,
                      background: doc.isInvoice
                          ? const Color(0xFFF1EBFF)
                          : AppColors.brandSoft,
                    ),
                  ),
                ),
                Expanded(
                  child: Text(
                    doc.partyName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 12, color: AppColors.ink),
                  ),
                ),
                SizedBox(
                  width: 90,
                  child: Text(
                    formatDay(doc.date),
                    style: AppText.number.copyWith(
                      fontSize: 10.5,
                      color: AppColors.muted,
                    ),
                  ),
                ),
                SizedBox(
                  width: 100,
                  child: Text(
                    formatMoney(doc.totalAmount),
                    textAlign: TextAlign.right,
                    style: AppText.number.copyWith(
                      fontSize: 11,
                      color: AppColors.muted,
                    ),
                  ),
                ),
                SizedBox(
                  width: 90,
                  child: Text(
                    formatMoney(doc.paidAmount),
                    textAlign: TextAlign.right,
                    style: AppText.number.copyWith(
                      fontSize: 11,
                      color: AppColors.success,
                    ),
                  ),
                ),
                SizedBox(
                  width: 96,
                  child: Text(
                    formatMoney(doc.outstanding),
                    textAlign: TextAlign.right,
                    style: AppText.number.copyWith(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: doc.outstanding > 0
                          ? AppColors.warning
                          : AppColors.muted,
                    ),
                  ),
                ),
                SizedBox(
                  width: 74,
                  child: Align(
                    alignment: Alignment.center,
                    child: doc.isInvoice
                        ? const Text(
                            '—',
                            style: TextStyle(
                              fontSize: 10.5,
                              color: AppColors.faint,
                            ),
                          )
                        : _MiniPill(
                            text: switch (doc.receivableStatus) {
                              'confirmed' => '已确认',
                              'rejected' => '已驳回',
                              _ => '待确认',
                            },
                            color: switch (doc.receivableStatus) {
                              'confirmed' => AppColors.success,
                              'rejected' => AppColors.danger,
                              _ => AppColors.warning,
                            },
                            background: switch (doc.receivableStatus) {
                              'confirmed' => AppColors.successSoft,
                              'rejected' => AppColors.dangerSoft,
                              _ => AppColors.warningSoft,
                            },
                          ),
                  ),
                ),
                SizedBox(
                  width: 84,
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      if (doc.needsConfirm)
                        _RowAction(
                          label: '确认',
                          color: AppColors.warning,
                          onTap: onConfirm,
                        )
                      else if (doc.canReceipt)
                        _RowAction(
                          label: '收款',
                          color: AppColors.brand,
                          onTap: onReceipt,
                        )
                      else
                        const Text(
                          '—',
                          style: TextStyle(
                            fontSize: 10.5,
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
      ),
    );
  }
}

class _PayableRow extends StatelessWidget {
  const _PayableRow({
    required this.doc,
    required this.onTap,
    required this.onPay,
  });

  final PayableDoc doc;
  final VoidCallback onTap;
  final VoidCallback onPay;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        hoverColor: const Color(0xFFF4F8FF),
        child: SizedBox(
          height: 52,
          child: Padding(
            padding: const EdgeInsets.only(left: 18, right: 10),
            child: Row(
              children: [
                SizedBox(
                  width: 96,
                  child: Text(
                    '#${doc.displayNumber}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppText.mono.copyWith(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w600,
                      color: AppColors.ink,
                    ),
                  ),
                ),
                Expanded(
                  child: Text(
                    doc.supplierName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 12, color: AppColors.ink),
                  ),
                ),
                SizedBox(
                  width: 92,
                  child: Text(
                    formatDay(doc.date),
                    style: AppText.number.copyWith(
                      fontSize: 10.5,
                      color: AppColors.muted,
                    ),
                  ),
                ),
                SizedBox(
                  width: 106,
                  child: Text(
                    formatMoney(doc.totalAmount),
                    textAlign: TextAlign.right,
                    style: AppText.number.copyWith(
                      fontSize: 11,
                      color: AppColors.muted,
                    ),
                  ),
                ),
                SizedBox(
                  width: 100,
                  child: Text(
                    formatMoney(doc.paidAmount),
                    textAlign: TextAlign.right,
                    style: AppText.number.copyWith(
                      fontSize: 11,
                      color: AppColors.success,
                    ),
                  ),
                ),
                SizedBox(
                  width: 100,
                  child: Text(
                    formatMoney(doc.outstanding),
                    textAlign: TextAlign.right,
                    style: AppText.number.copyWith(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: AppColors.danger,
                    ),
                  ),
                ),
                SizedBox(
                  width: 82,
                  child: Align(
                    alignment: Alignment.center,
                    child: _MiniPill(
                      text: doc.partiallyPaid ? '部分付款' : '未付款',
                      color: doc.partiallyPaid
                          ? AppColors.warning
                          : AppColors.danger,
                      background: doc.partiallyPaid
                          ? AppColors.warningSoft
                          : AppColors.dangerSoft,
                    ),
                  ),
                ),
                SizedBox(
                  width: 88,
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      _RowAction(
                        label: '付款',
                        color: AppColors.danger,
                        onTap: onPay,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _CashRow extends StatelessWidget {
  const _CashRow({required this.day});

  final CashFlowDay day;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 48,
      child: Padding(
        padding: const EdgeInsets.only(left: 18, right: 18),
        child: Row(
          children: [
            SizedBox(
              width: 140,
              child: Text(
                day.date,
                style: AppText.number.copyWith(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink2,
                ),
              ),
            ),
            SizedBox(
              width: 150,
              child: Text(
                day.inflow > 0 ? '+${formatMoney(day.inflow)}' : '—',
                textAlign: TextAlign.right,
                style: AppText.number.copyWith(
                  fontSize: 11.5,
                  color: AppColors.success,
                ),
              ),
            ),
            SizedBox(
              width: 150,
              child: Text(
                day.outflow > 0 ? '-${formatMoney(day.outflow)}' : '—',
                textAlign: TextAlign.right,
                style: AppText.number.copyWith(
                  fontSize: 11.5,
                  color: AppColors.danger,
                ),
              ),
            ),
            SizedBox(
              width: 150,
              child: Text(
                formatMoney(day.net),
                textAlign: TextAlign.right,
                style: AppText.number.copyWith(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                  color: day.net >= 0 ? AppColors.ink : AppColors.danger,
                ),
              ),
            ),
            Expanded(
              child: Text(
                day.net >= 0 ? '当日净流入' : '当日净流出',
                style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _MiniPill extends StatelessWidget {
  const _MiniPill({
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
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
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

class _RowAction extends StatelessWidget {
  const _RowAction({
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
      color: color.withValues(alpha: 0.09),
      borderRadius: BorderRadius.circular(5),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(5),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
          child: Text(
            label,
            style: TextStyle(
              fontSize: 10,
              color: color,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ),
    );
  }
}

class _LocalPager extends StatelessWidget {
  const _LocalPager({
    required this.page,
    required this.totalPages,
    required this.size,
    required this.onPrev,
    required this.onNext,
    required this.onSize,
  });

  final int page;
  final int totalPages;
  final int size;
  final VoidCallback onPrev;
  final VoidCallback onNext;
  final ValueChanged<int> onSize;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          height: 28,
          padding: const EdgeInsets.symmetric(horizontal: 7),
          decoration: BoxDecoration(
            color: AppColors.surfaceAlt,
            borderRadius: BorderRadius.circular(5),
            border: Border.all(color: AppColors.border),
          ),
          child: DropdownButtonHideUnderline(
            child: DropdownButton<int>(
              value: size,
              isDense: true,
              style: const TextStyle(fontSize: 10.5, color: AppColors.ink2),
              items: const [
                DropdownMenuItem(value: 10, child: Text('10 / 页')),
                DropdownMenuItem(value: 20, child: Text('20 / 页')),
                DropdownMenuItem(value: 50, child: Text('50 / 页')),
              ],
              onChanged: (value) => value == null ? null : onSize(value),
            ),
          ),
        ),
        const SizedBox(width: 8),
        _PagerButton(
          icon: Icons.chevron_left_rounded,
          onTap: page > 1 ? onPrev : null,
        ),
        const SizedBox(width: 4),
        Text(
          '$page / $totalPages',
          style: const TextStyle(
            fontSize: 10.5,
            color: AppColors.ink2,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(width: 4),
        _PagerButton(
          icon: Icons.chevron_right_rounded,
          onTap: page < totalPages ? onNext : null,
        ),
      ],
    );
  }
}

class _PagerButton extends StatelessWidget {
  const _PagerButton({required this.icon, this.onTap});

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

class _EmptyFinance extends StatelessWidget {
  const _EmptyFinance({required this.loading, required this.text});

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
            const Icon(
              Icons.account_balance_wallet_outlined,
              size: 28,
              color: AppColors.faint,
            ),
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
