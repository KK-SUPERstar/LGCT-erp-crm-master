import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'format.dart';
import 'models.dart';
import 'purchase_create_dialog.dart';
import 'sale_create_dialog.dart';
import 'theme.dart';

class OverviewView extends StatefulWidget {
  const OverviewView({
    super.key,
    required this.controller,
    required this.onNavigate,
  });

  final AppController controller;
  final ValueChanged<int> onNavigate;

  @override
  State<OverviewView> createState() => _OverviewViewState();
}

class _OverviewViewState extends State<OverviewView> {
  final ScrollController _scroll = ScrollController();

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  double get _receivableOpen => widget.controller.receivables.fold(
    0,
    (sum, doc) => sum + doc.outstanding,
  );

  double get _payableOpen =>
      widget.controller.payables.fold(0, (sum, doc) => sum + doc.outstanding);

  int get _pendingConfirm =>
      widget.controller.receivables.where((doc) => doc.needsConfirm).length;

  int get _pendingReceipt =>
      widget.controller.receivables.where((doc) => doc.canReceipt).length;

  List<Product> get _lowStock {
    final rows = widget.controller.products.where((p) => p.isLowStock).toList()
      ..sort((a, b) {
        final da = a.minStock - a.stock;
        final db = b.minStock - b.stock;
        if (db != da) return db.compareTo(da);
        return a.name.compareTo(b.name);
      });
    return rows;
  }

  List<ReceivableDoc> get _largestOpen {
    final rows =
        widget.controller.receivables
            .where((doc) => doc.outstanding > 0.005)
            .toList()
          ..sort((a, b) => b.outstanding.compareTo(a.outstanding));
    return rows.take(2).toList();
  }

  double get _catalogReceivable {
    final value = widget.controller.receivables.fold(
      0.0,
      (sum, doc) => sum + doc.totalAmount - doc.returnDeducted,
    );
    return value <= 0 ? 0 : value;
  }

  double get _collectionRate {
    final base = _catalogReceivable;
    if (base <= 0) return 0;
    final rate = (base - _receivableOpen) / base;
    return rate.clamp(0, 1);
  }

  List<CashFlowDay> get _recentFlow {
    final rows = [...widget.controller.financeStats.cashFlow]
      ..sort((a, b) => a.date.compareTo(b.date));
    return rows.length <= 3 ? rows : rows.sublist(rows.length - 3);
  }

  Future<void> _openTask(_TaskData data) async {
    final filter = data.filter;
    if (filter != null) {
      if (data.nav == 3) {
        await widget.controller.setPurchaseFilter(filter);
      } else if (data.nav == 4) {
        await widget.controller.setSaleFilter(filter);
      }
    }
    if (!mounted) return;
    widget.onNavigate(data.nav);
  }

  Future<void> _createPurchase() async {
    final result = await showPurchaseCreateDialog(
      context,
      controller: widget.controller,
    );
    if (!mounted || result == null || !result.ok) return;
    _toast(result.message);
  }

  Future<void> _createSale() async {
    final result = await showSaleCreateDialog(
      context,
      controller: widget.controller,
    );
    if (!mounted || result == null || !result.ok) return;
    _toast(result.message);
  }

  void _toast(String message) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        behavior: SnackBarBehavior.floating,
        width: 420,
        backgroundColor: AppColors.ink,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final controller = widget.controller;
    final stats = controller.financeStats;
    final canPurchase = controller.hasModule('purchase');
    final canSale = controller.hasModule('sale');
    final canFinance = controller.hasModule('finance');
    final canProduct = controller.hasModule('product');
    final canApprove = controller.canAction('approve');
    final tasks = [
      if (canPurchase) ...[
        _TaskData(
          label: '采购待审核',
          count: controller.purchaseStats.pendingAudit,
          hint: '审核后才能收货入库',
          icon: Icons.fact_check_outlined,
          color: AppColors.warning,
          soft: AppColors.warningSoft,
          nav: 3,
          filter: 'audit',
        ),
        _TaskData(
          label: '采购待收货',
          count: controller.purchaseStats.pendingReceive,
          hint: '收货即同步库存与应付',
          icon: Icons.inventory_outlined,
          color: AppColors.brand,
          soft: AppColors.brandSoft,
          nav: 3,
          filter: 'receive',
        ),
      ],
      if (canSale) ...[
        if (canApprove)
          _TaskData(
            label: '销售待审价',
            count: controller.saleStats.pendingPriceAudit,
            hint: '价格确认后放行出库',
            icon: Icons.price_check_outlined,
            color: const Color(0xFF7C3AED),
            soft: const Color(0xFFF1EBFF),
            nav: 4,
            filter: 'audit',
          ),
        _TaskData(
          label: '销售待出库',
          count: controller.saleStats.pendingDelivery,
          hint: '检查拣货并确认出库',
          icon: Icons.local_shipping_outlined,
          color: AppColors.success,
          soft: AppColors.successSoft,
          nav: 4,
          filter: 'delivery',
        ),
      ],
      if (canFinance) ...[
        _TaskData(
          label: '应收待确认',
          count: _pendingConfirm,
          hint: '财务确认后允许收款',
          icon: Icons.request_quote_outlined,
          color: AppColors.warning,
          soft: AppColors.warningSoft,
          nav: 5,
        ),
        _TaskData(
          label: '应收待收款',
          count: _pendingReceipt,
          hint: '按台账逐单登记回款',
          icon: Icons.payments_outlined,
          color: AppColors.danger,
          soft: AppColors.dangerSoft,
          nav: 5,
        ),
      ],
    ];

    return Scrollbar(
      controller: _scroll,
      thumbVisibility: true,
      child: SingleChildScrollView(
        controller: _scroll,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final wide = constraints.maxWidth >= 1020;
            final body = <Widget>[
              _kpis(controller),
              const SizedBox(height: 14),
              if (wide && canFinance)
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(flex: 3, child: _taskCard(tasks)),
                    const SizedBox(width: 14),
                    Expanded(flex: 2, child: _moneyCard(controller, stats)),
                  ],
                )
              else if (wide)
                _taskCard(tasks)
              else ...[
                _taskCard(tasks),
                if (canFinance) ...[
                  const SizedBox(height: 14),
                  _moneyCard(controller, stats),
                ],
              ],
              if (canProduct || canFinance) ...[
                const SizedBox(height: 14),
                if (wide && canProduct && canFinance)
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(flex: 3, child: _stockCard(controller)),
                      const SizedBox(width: 14),
                      Expanded(flex: 2, child: _receivableCard(controller)),
                    ],
                  )
                else if (canProduct)
                  _stockCard(controller)
                else
                  _receivableCard(controller),
              ],
            ];
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: body,
            );
          },
        ),
      ),
    );
  }

  Widget _kpis(AppController controller) {
    final stats = controller.financeStats;
    final cards = <Widget>[
      if (controller.hasModule('sale'))
        _KpiCard(
          label: '销售总额',
          value: formatMoney(controller.saleStats.revenue),
          hint:
              '${formatInt(controller.saleStats.count)} 张有效单 · '
              '毛利 ${formatMoney(controller.saleStats.grossProfit)}',
          icon: Icons.show_chart_rounded,
          color: AppColors.brand,
          soft: AppColors.brandSoft,
        ),
      if (controller.hasModule('finance')) ...[
        _KpiCard(
          label: '应收未收',
          value: formatMoney(_receivableOpen),
          hint:
              '${formatInt(controller.receivables.length)} 张未收 · '
              '${formatInt(_pendingConfirm)} 张待确认',
          icon: Icons.request_quote_outlined,
          color: const Color(0xFFB26B00),
          soft: const Color(0xFFFFF8E8),
        ),
        _KpiCard(
          label: '应付未付',
          value: formatMoney(_payableOpen),
          hint: '${formatInt(controller.payables.length)} 张已入库采购',
          icon: Icons.receipt_long_outlined,
          color: AppColors.danger,
          soft: AppColors.dangerSoft,
        ),
        _KpiCard(
          label: '现金余额',
          value: formatMoney(stats.cash),
          hint: '累计净利润 ${formatMoney(stats.netProfit)}',
          icon: Icons.account_balance_wallet_outlined,
          color: const Color(0xFF0F766E),
          soft: const Color(0xFFE8F7F4),
        ),
      ],
    ];
    if (cards.isEmpty) {
      return Container(
        padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: AppColors.border),
        ),
        child: const Text(
          '当前角色仅有概览权限，暂无业务数据可展示。',
          style: TextStyle(fontSize: 12, color: AppColors.muted),
        ),
      );
    }
    return Row(
      children: [
        for (var i = 0; i < cards.length; i++) ...[
          if (i > 0) const SizedBox(width: 12),
          Expanded(child: cards[i]),
        ],
      ],
    );
  }

  Widget _taskCard(List<_TaskData> tasks) {
    return _Panel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const _PanelTitle(
                title: '待处理事项',
                subtitle: '按单据当前状态实时汇总，点击直达对应模块',
                icon: Icons.checklist_rtl_rounded,
              ),
              const Spacer(),
              if (widget.controller.canCreatePurchase)
                TextButton.icon(
                  onPressed: _createPurchase,
                  icon: const Icon(Icons.add_rounded, size: 16),
                  label: const Text('采购单'),
                ),
              if (widget.controller.canCreateSale)
                TextButton.icon(
                  onPressed: _createSale,
                  icon: const Icon(Icons.add_rounded, size: 16),
                  label: const Text('销售单'),
                ),
            ],
          ),
          const SizedBox(height: 14),
          if (tasks.isEmpty)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 22),
              decoration: BoxDecoration(
                color: AppColors.surfaceAlt,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: AppColors.borderSoft),
              ),
              child: const Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(
                    Icons.check_circle_outline_rounded,
                    size: 18,
                    color: AppColors.success,
                  ),
                  SizedBox(width: 8),
                  Text(
                    '当前权限范围内没有待处理事项',
                    style: TextStyle(fontSize: 11.5, color: AppColors.muted),
                  ),
                ],
              ),
            )
          else
            LayoutBuilder(
              builder: (context, constraints) {
                final columns = constraints.maxWidth >= 700 ? 3 : 2;
                final width =
                    (constraints.maxWidth - 10 * (columns - 1)) / columns;
                return Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  children: [
                    for (final task in tasks)
                      SizedBox(
                        width: width,
                        child: _TaskTile(
                          data: task,
                          onTap: () => _openTask(task),
                        ),
                      ),
                  ],
                );
              },
            ),
        ],
      ),
    );
  }

  Widget _moneyCard(AppController controller, FinanceStats stats) {
    final flows = _recentFlow;
    final netAssets = stats.assetsTotal - _payableOpen;
    final rate = _collectionRate;
    return _Panel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const _PanelTitle(
            title: '资金与利润',
            subtitle: '来自财务快照与最近现金流水',
            icon: Icons.pie_chart_outline_rounded,
          ),
          const SizedBox(height: 16),
          Text(
            formatMoney(stats.cash),
            style: const TextStyle(
              fontSize: 24,
              fontWeight: FontWeight.w700,
              color: AppColors.ink,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
          const SizedBox(height: 3),
          const Text(
            '当前现金余额',
            style: TextStyle(fontSize: 10.5, color: AppColors.muted),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: _MiniMetric(
                  label: '累计净利润',
                  value: formatMoney(stats.netProfit),
                  color: stats.netProfit >= 0
                      ? AppColors.success
                      : AppColors.danger,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: _MiniMetric(
                  label: '净资产',
                  value: formatMoney(netAssets),
                  color: AppColors.ink2,
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              const Text(
                '应收回款率',
                style: TextStyle(fontSize: 11, color: AppColors.muted),
              ),
              const Spacer(),
              Text(
                '${(rate * 100).toStringAsFixed(1)}%',
                style: const TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  color: AppColors.brand,
                ),
              ),
            ],
          ),
          const SizedBox(height: 7),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              minHeight: 6,
              value: rate,
              color: AppColors.brand,
              backgroundColor: AppColors.brandSoft,
            ),
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              const Text(
                '近期现金流',
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink2,
                ),
              ),
              const Spacer(),
              Text(
                '${formatInt(flows.length)} 天',
                style: const TextStyle(fontSize: 10, color: AppColors.faint),
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (flows.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 10),
              child: Text(
                '暂无收款 / 付款流水',
                style: TextStyle(fontSize: 11, color: AppColors.faint),
              ),
            )
          else
            for (final day in flows) _FlowLine(day: day),
        ],
      ),
    );
  }

  Widget _stockCard(AppController controller) {
    final low = _lowStock;
    final top = low.take(2).toList();
    return _Panel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              _PanelTitle(
                title: '库存预警',
                subtitle:
                    '${formatInt(low.length)} 个 SKU 低于安全线，'
                    '共 ${formatInt(controller.products.length)} 个档案',
                icon: Icons.warning_amber_rounded,
              ),
              const Spacer(),
              TextButton(
                onPressed: () => widget.onNavigate(2),
                child: const Text('查看商品'),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (top.isEmpty)
            const _EmptyHint(icon: Icons.verified_rounded, text: '所有商品库存高于安全线')
          else ...[
            const _StockHeader(),
            const SizedBox(height: 4),
            for (final product in top)
              _StockLine(product: product, onTap: () => widget.onNavigate(3)),
            if (low.length > top.length)
              Padding(
                padding: const EdgeInsets.only(top: 9),
                child: Text(
                  '另有 ${formatInt(low.length - top.length)} 个低库存 SKU，进入商品管理查看全部',
                  style: const TextStyle(fontSize: 10, color: AppColors.faint),
                ),
              ),
          ],
        ],
      ),
    );
  }

  Widget _receivableCard(AppController controller) {
    final rows = _largestOpen;
    return _Panel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const _PanelTitle(
                title: '大额未收',
                subtitle: '按未收余额排序的应收单据',
                icon: Icons.stacked_line_chart_rounded,
              ),
              const Spacer(),
              TextButton(
                onPressed: () => widget.onNavigate(5),
                child: const Text('查看台账'),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (rows.isEmpty)
            const _EmptyHint(icon: Icons.task_alt_rounded, text: '当前没有未收单据')
          else
            for (final doc in rows) _ReceivableLine(doc: doc),
          if (_pendingReceipt + _pendingConfirm > rows.length)
            Padding(
              padding: const EdgeInsets.only(top: 9),
              child: Text(
                '另有 ${formatInt(_pendingReceipt + _pendingConfirm - rows.length)} 张待处理应收，进入台账逐单跟进',
                style: const TextStyle(fontSize: 10, color: AppColors.faint),
              ),
            ),
        ],
      ),
    );
  }
}

class _Panel extends StatelessWidget {
  const _Panel({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      child: child,
    );
  }
}

class _PanelTitle extends StatelessWidget {
  const _PanelTitle({
    required this.title,
    required this.subtitle,
    required this.icon,
  });

  final String title;
  final String subtitle;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 30,
          height: 30,
          decoration: BoxDecoration(
            color: AppColors.brandSoft,
            borderRadius: BorderRadius.circular(7),
          ),
          child: Icon(icon, size: 17, color: AppColors.brand),
        ),
        const SizedBox(width: 10),
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              title,
              style: const TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w700,
                color: AppColors.ink,
              ),
            ),
            const SizedBox(height: 2),
            Text(
              subtitle,
              style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
          ],
        ),
      ],
    );
  }
}

class _KpiCard extends StatelessWidget {
  const _KpiCard({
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
      height: 104,
      padding: const EdgeInsets.fromLTRB(17, 14, 15, 13),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text(
                label,
                style: const TextStyle(fontSize: 11, color: AppColors.muted),
              ),
              const Spacer(),
              Container(
                width: 26,
                height: 26,
                decoration: BoxDecoration(
                  color: soft,
                  borderRadius: BorderRadius.circular(6),
                ),
                child: Icon(icon, size: 16, color: color),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontSize: 22,
              fontWeight: FontWeight.w700,
              color: AppColors.ink,
              fontFeatures: [FontFeature.tabularFigures()],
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
    );
  }
}

class _TaskData {
  const _TaskData({
    required this.label,
    required this.count,
    required this.hint,
    required this.icon,
    required this.color,
    required this.soft,
    required this.nav,
    this.filter,
  });

  final String label;
  final int count;
  final String hint;
  final IconData icon;
  final Color color;
  final Color soft;
  final int nav;
  final String? filter;
}

class _TaskTile extends StatelessWidget {
  const _TaskTile({required this.data, required this.onTap});

  final _TaskData data;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final empty = data.count == 0;
    return Material(
      color: AppColors.surfaceAlt,
      borderRadius: BorderRadius.circular(8),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(8),
        child: Container(
          height: 92,
          padding: const EdgeInsets.fromLTRB(12, 11, 10, 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: AppColors.borderSoft),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 32,
                height: 32,
                decoration: BoxDecoration(
                  color: empty ? const Color(0xFFF0F3F8) : data.soft,
                  borderRadius: BorderRadius.circular(7),
                ),
                child: Icon(
                  data.icon,
                  size: 17,
                  color: empty ? AppColors.faint : data.color,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      data.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w600,
                        color: empty ? AppColors.faint : AppColors.ink2,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      data.hint,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 9.5,
                        height: 1.35,
                        color: AppColors.muted,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Text(
                formatInt(data.count),
                style: TextStyle(
                  fontSize: 23,
                  height: 1,
                  fontWeight: FontWeight.w700,
                  color: empty ? AppColors.faint : data.color,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MiniMetric extends StatelessWidget {
  const _MiniMetric({
    required this.label,
    required this.value,
    required this.color,
  });

  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(fontSize: 10, color: AppColors.muted),
        ),
        const SizedBox(height: 4),
        Text(
          value,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w700,
            color: color,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}

class _FlowLine extends StatelessWidget {
  const _FlowLine({required this.day});

  final CashFlowDay day;

  @override
  Widget build(BuildContext context) {
    final positive = day.net >= 0;
    final color = positive ? AppColors.success : AppColors.danger;
    final label = day.date.length >= 10 ? day.date.substring(5, 10) : day.date;
    return Container(
      height: 27,
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          SizedBox(
            width: 46,
            child: Text(
              label,
              style: const TextStyle(fontSize: 10, color: AppColors.muted),
            ),
          ),
          Expanded(
            child: Text(
              '流入 ${formatMoney(day.inflow)} / 流出 ${formatMoney(day.outflow)}',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 9.5, color: AppColors.faint),
            ),
          ),
          Text(
            '${positive ? '+' : ''}${formatMoney(day.net)}',
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w600,
              color: color,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class _StockHeader extends StatelessWidget {
  const _StockHeader();

  @override
  Widget build(BuildContext context) {
    const style = TextStyle(fontSize: 10, color: AppColors.faint);
    return const Row(
      children: [
        SizedBox(width: 200, child: Text('商品', style: style)),
        SizedBox(width: 90, child: Text('当前库存', style: style)),
        SizedBox(width: 80, child: Text('安全线', style: style)),
        Expanded(child: Text('缺口', style: style)),
        SizedBox(width: 56, child: Text('操作', style: style)),
      ],
    );
  }
}

class _StockLine extends StatelessWidget {
  const _StockLine({required this.product, required this.onTap});

  final Product product;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final gap = product.minStock - product.stock;
    return Container(
      height: 40,
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          SizedBox(
            width: 200,
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    product.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w600,
                      color: AppColors.ink2,
                    ),
                  ),
                ),
                if (product.category.isNotEmpty)
                  Text(
                    product.category,
                    style: const TextStyle(fontSize: 9, color: AppColors.faint),
                  ),
              ],
            ),
          ),
          SizedBox(
            width: 90,
            child: Text(
              '${formatQty(product.stock)} ${product.unit}',
              style: const TextStyle(
                fontSize: 11,
                color: AppColors.danger,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          SizedBox(
            width: 80,
            child: Text(
              formatQty(product.minStock),
              style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
          ),
          Expanded(
            child: Text(
              gap > 0 ? '缺 ${formatQty(gap)}' : '已售罄',
              style: const TextStyle(fontSize: 10.5, color: AppColors.warning),
            ),
          ),
          SizedBox(
            width: 56,
            child: TextButton(
              onPressed: onTap,
              style: TextButton.styleFrom(
                padding: EdgeInsets.zero,
                minimumSize: const Size(0, 28),
                alignment: Alignment.centerLeft,
              ),
              child: const Text('补货'),
            ),
          ),
        ],
      ),
    );
  }
}

class _ReceivableLine extends StatelessWidget {
  const _ReceivableLine({required this.doc});

  final ReceivableDoc doc;

  @override
  Widget build(BuildContext context) {
    final days = DateTime.now().difference(doc.date).inDays;
    final overdue = days > 30;
    return Container(
      height: 42,
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          Container(
            width: 26,
            height: 26,
            decoration: BoxDecoration(
              color: doc.needsConfirm
                  ? AppColors.warningSoft
                  : AppColors.brandSoft,
              borderRadius: BorderRadius.circular(6),
            ),
            child: Icon(
              doc.isInvoice
                  ? Icons.description_outlined
                  : Icons.receipt_outlined,
              size: 14,
              color: doc.needsConfirm ? AppColors.warning : AppColors.brand,
            ),
          ),
          const SizedBox(width: 9),
          Expanded(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '#${doc.displayNumber}  ${doc.partyName}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: AppColors.ink2,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  overdue ? '已挂账 $days 天' : '下单 ${formatDay(doc.date)}',
                  style: TextStyle(
                    fontSize: 9.5,
                    color: overdue ? AppColors.danger : AppColors.faint,
                  ),
                ),
              ],
            ),
          ),
          Text(
            formatMoney(doc.outstanding),
            style: const TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: AppColors.danger,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class _EmptyHint extends StatelessWidget {
  const _EmptyHint({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 96,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(icon, size: 18, color: AppColors.success),
          const SizedBox(width: 8),
          Text(
            text,
            style: const TextStyle(fontSize: 11.5, color: AppColors.muted),
          ),
        ],
      ),
    );
  }
}
