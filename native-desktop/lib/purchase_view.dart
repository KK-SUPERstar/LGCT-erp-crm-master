import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'format.dart';
import 'models.dart';
import 'purchase_create_dialog.dart';
import 'purchase_detail_sheet.dart';
import 'theme.dart';

class PurchaseView extends StatefulWidget {
  const PurchaseView({
    super.key,
    required this.controller,
    this.title = '采购单',
    this.subtitle = '下单、审核、收货，库存与应付同步更新',
  });

  final AppController controller;
  final String title;
  final String subtitle;

  @override
  State<PurchaseView> createState() => _PurchaseViewState();
}

class _PurchaseViewState extends State<PurchaseView> {
  final TextEditingController _search = TextEditingController();
  final ScrollController _scroll = ScrollController();
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _search.text = widget.controller.purchaseQuery;
    _search.addListener(_onSearchChanged);
  }

  void _onSearchChanged() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), () {
      widget.controller.setPurchaseQuery(_search.text);
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.removeListener(_onSearchChanged);
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = widget.controller;
    final rows = controller.purchases;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _stats(controller.purchaseStats),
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
                if (controller.purchaseLoading)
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
                const _PurchaseHeader(),
                const Divider(height: 1),
                Expanded(
                  child: controller.loading && rows.isEmpty
                      ? const _EmptyBody(loading: true, text: '正在加载采购单')
                      : rows.isEmpty
                      ? _EmptyBody(
                          loading: false,
                          text: controller.purchaseQuery.isNotEmpty
                              ? '当前筛选下没有采购单'
                              : '暂无采购单，点击右上角新增',
                        )
                      : Scrollbar(
                          controller: _scroll,
                          thumbVisibility: true,
                          child: ListView.builder(
                            controller: _scroll,
                            itemExtent: 52,
                            itemCount: rows.length,
                            itemBuilder: (context, index) {
                              final purchase = rows[index];
                              return _PurchaseRow(
                                purchase: purchase,
                                onTap: () => _openDetail(purchase),
                                onAudit: () => _openDetail(purchase),
                                onReceive: () => _quickReceive(purchase),
                              );
                            },
                          ),
                        ),
                ),
                const Divider(height: 1),
                Container(
                  height: 38,
                  padding: const EdgeInsets.symmetric(horizontal: 18),
                  alignment: Alignment.centerLeft,
                  child: const Text(
                    '创建 → 审核 → 收货入库，应付在收货后生效',
                    style: TextStyle(fontSize: 10.5, color: AppColors.faint),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _stats(PurchaseStats stats) {
    return Row(
      children: [
        Expanded(
          child: _StatCard(
            label: '采购总额',
            value: formatMoney(stats.total),
            hint: '${formatInt(stats.count)} 张有效采购单',
            icon: Icons.account_balance_wallet_outlined,
            color: AppColors.brand,
            soft: AppColors.brandSoft,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _StatCard(
            label: '待审核',
            value: formatInt(stats.pendingAudit),
            hint: '审核通过后才可收货',
            icon: Icons.fact_check_outlined,
            color: AppColors.warning,
            soft: AppColors.warningSoft,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _StatCard(
            label: '待收货',
            value: formatInt(stats.pendingReceive),
            hint: '已审核，等待入库',
            icon: Icons.local_shipping_outlined,
            color: const Color(0xFF0F766E),
            soft: const Color(0xFFE8F7F4),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _StatCard(
            label: '应付余额',
            value: formatMoney(stats.openPayable),
            hint: '已收货未付金额',
            icon: Icons.receipt_long_outlined,
            color: AppColors.danger,
            soft: AppColors.dangerSoft,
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
          Text(widget.title, style: AppText.sectionTitle),
          const SizedBox(width: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
            decoration: BoxDecoration(
              color: AppColors.brandSoft,
              borderRadius: BorderRadius.circular(5),
            ),
            child: Text(
              '${formatInt(controller.purchasePage.count)} 笔',
              style: const TextStyle(
                fontSize: 10.5,
                color: AppColors.brand,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Text(
            widget.subtitle,
            style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
          ),
          const Spacer(),
          if (!controller.canCreatePurchase)
            const Padding(
              padding: EdgeInsets.only(right: 4),
              child: Text(
                '当前账号没有采购开单权限',
                style: TextStyle(fontSize: 10.5, color: AppColors.muted),
              ),
            )
          else
            FilledButton.icon(
              onPressed: _openCreate,
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 34),
                padding: const EdgeInsets.symmetric(horizontal: 12),
              ),
              icon: const Icon(Icons.add_rounded, size: 17),
              label: const Text('新增采购单'),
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
            width: 240,
            height: 34,
            child: TextField(
              controller: _search,
              style: const TextStyle(fontSize: 12.5),
              decoration: const InputDecoration(
                hintText: '搜索采购单号',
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
          const SizedBox(width: 9),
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
                value: controller.purchaseSupplier.isEmpty
                    ? 'all'
                    : controller.purchaseSupplier,
                isDense: true,
                style: const TextStyle(fontSize: 11.5, color: AppColors.ink2),
                items: [
                  const DropdownMenuItem(value: 'all', child: Text('全部供应商')),
                  for (final supplier in controller.suppliers)
                    DropdownMenuItem(
                      value: supplier.id,
                      child: Text(
                        supplier.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
                onChanged: (value) {
                  if (value == null) return;
                  controller.setPurchaseSupplier(value == 'all' ? '' : value);
                  _scrollTop();
                },
              ),
            ),
          ),
          const SizedBox(width: 10),
          _FilterChip(
            label: '全部',
            selected: controller.purchaseFilter == 'all',
            onTap: () => _filter('all'),
          ),
          const SizedBox(width: 6),
          _FilterChip(
            label: '待审核',
            selected: controller.purchaseFilter == 'audit',
            onTap: () => _filter('audit'),
          ),
          const SizedBox(width: 6),
          _FilterChip(
            label: '待收货',
            selected: controller.purchaseFilter == 'receive',
            onTap: () => _filter('receive'),
          ),
          const SizedBox(width: 6),
          _FilterChip(
            label: '已收货',
            selected: controller.purchaseFilter == 'received',
            onTap: () => _filter('received'),
          ),
          const SizedBox(width: 6),
          _FilterChip(
            label: '已作废',
            selected: controller.purchaseFilter == 'cancelled',
            onTap: () => _filter('cancelled'),
          ),
          const Spacer(),
          _Pager(
            page: controller.purchasePage.page,
            totalPages: controller.purchasePage.totalPages,
            size: controller.purchasePage.size,
            onPrev: () {
              controller.goToPurchasePage(controller.purchasePage.page - 1);
              _scrollTop();
            },
            onNext: () {
              controller.goToPurchasePage(controller.purchasePage.page + 1);
              _scrollTop();
            },
            onSize: (size) {
              controller.setPurchaseSize(size);
              _scrollTop();
            },
          ),
        ],
      ),
    );
  }

  Future<void> _filter(String filter) async {
    await widget.controller.setPurchaseFilter(filter);
    _scrollTop();
  }

  Future<void> _openCreate() async {
    final result = await showPurchaseCreateDialog(
      context,
      controller: widget.controller,
    );
    if (!mounted || result == null || !result.ok) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(result.message),
        behavior: SnackBarBehavior.floating,
        width: 420,
        backgroundColor: AppColors.ink,
      ),
    );
  }

  Future<void> _openDetail(Purchase purchase) async {
    final result = await showPurchaseDetailSheet(
      context,
      purchase: purchase,
      controller: widget.controller,
    );
    if (!mounted || result == null || !result.ok) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(result.message),
        behavior: SnackBarBehavior.floating,
        width: 420,
        backgroundColor: AppColors.ink,
      ),
    );
  }

  Future<void> _quickReceive(Purchase purchase) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('确认收货'),
        content: Text(
          '采购单 #${purchase.displayNumber} 将按明细入库，'
          '更新移动加权成本并生成应付。',
          style: const TextStyle(height: 1.6),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('确认收货'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    final result = await widget.controller.receivePurchase(purchase);
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(result.message),
        behavior: SnackBarBehavior.floating,
        width: 420,
        backgroundColor: result.ok ? AppColors.ink : AppColors.danger,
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

class _PurchaseHeader extends StatelessWidget {
  const _PurchaseHeader();

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 38,
      color: AppColors.surfaceAlt,
      padding: const EdgeInsets.only(left: 18),
      child: const Row(
        children: [
          SizedBox(width: 96, child: Text('单号', style: _headerStyle)),
          Expanded(child: Text('供应商', style: _headerStyle)),
          SizedBox(width: 92, child: Text('下单日期', style: _headerStyle)),
          SizedBox(
            width: 54,
            child: Text('行', textAlign: TextAlign.right, style: _headerStyle),
          ),
          SizedBox(
            width: 106,
            child: Text('金额', textAlign: TextAlign.right, style: _headerStyle),
          ),
          SizedBox(
            width: 78,
            child: Text('收货', textAlign: TextAlign.center, style: _headerStyle),
          ),
          SizedBox(
            width: 78,
            child: Text('审核', textAlign: TextAlign.center, style: _headerStyle),
          ),
          SizedBox(
            width: 120,
            child: Text('操作', textAlign: TextAlign.right, style: _headerStyle),
          ),
        ],
      ),
    );
  }
}

const _headerStyle = TextStyle(
  fontSize: 11,
  color: AppColors.muted,
  fontWeight: FontWeight.w600,
);

class _PurchaseRow extends StatelessWidget {
  const _PurchaseRow({
    required this.purchase,
    required this.onTap,
    required this.onAudit,
    required this.onReceive,
  });

  final Purchase purchase;
  final VoidCallback onTap;
  final VoidCallback onAudit;
  final VoidCallback onReceive;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        hoverColor: const Color(0xFFF4F8FF),
        child: Container(
          padding: const EdgeInsets.only(left: 18, right: 10),
          decoration: const BoxDecoration(
            border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
          ),
          child: Row(
            children: [
              SizedBox(
                width: 96,
                child: Text(
                  '#${purchase.displayNumber}',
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
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      purchase.supplierName.isEmpty
                          ? '未指定供应商'
                          : purchase.supplierName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 12,
                        color: AppColors.ink,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      purchase.note.isEmpty
                          ? '${purchase.items.length} 条明细'
                          : purchase.note,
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
              SizedBox(
                width: 92,
                child: Text(
                  formatDay(purchase.date),
                  style: AppText.number.copyWith(
                    fontSize: 10.5,
                    color: AppColors.muted,
                  ),
                ),
              ),
              SizedBox(
                width: 54,
                child: Text(
                  '${purchase.items.length}',
                  textAlign: TextAlign.right,
                  style: AppText.number.copyWith(fontSize: 11),
                ),
              ),
              SizedBox(
                width: 106,
                child: Text(
                  formatMoney(purchase.totalAmount),
                  textAlign: TextAlign.right,
                  style: AppText.number.copyWith(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              SizedBox(
                width: 78,
                child: Align(
                  alignment: Alignment.center,
                  child: _StatusPill(
                    text: switch (purchase.status) {
                      'received' => '已收货',
                      'cancelled' => '已作废',
                      _ => '待收货',
                    },
                    color: switch (purchase.status) {
                      'received' => AppColors.success,
                      'cancelled' => AppColors.muted,
                      _ => AppColors.warning,
                    },
                    background: switch (purchase.status) {
                      'received' => AppColors.successSoft,
                      'cancelled' => AppColors.surfaceAlt,
                      _ => AppColors.warningSoft,
                    },
                  ),
                ),
              ),
              SizedBox(
                width: 78,
                child: Align(
                  alignment: Alignment.center,
                  child: _StatusPill(
                    text: switch (purchase.auditStatus) {
                      'approved' => '已审核',
                      'rejected' => '已驳回',
                      _ => '待审核',
                    },
                    color: switch (purchase.auditStatus) {
                      'approved' => AppColors.success,
                      'rejected' => AppColors.danger,
                      _ => AppColors.warning,
                    },
                    background: switch (purchase.auditStatus) {
                      'approved' => AppColors.successSoft,
                      'rejected' => AppColors.dangerSoft,
                      _ => AppColors.warningSoft,
                    },
                  ),
                ),
              ),
              SizedBox(
                width: 120,
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    if (purchase.needsAudit)
                      _TextAction(
                        label: '审核',
                        color: AppColors.brand,
                        onTap: onAudit,
                      )
                    else if (purchase.needsReceive)
                      _TextAction(
                        label: '收货',
                        color: AppColors.success,
                        onTap: onReceive,
                      ),
                    const SizedBox(width: 6),
                    _IconAction(
                      tooltip: '查看详情',
                      icon: Icons.chevron_right_rounded,
                      onTap: onTap,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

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
          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 4),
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
          width: 28,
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
        _PageButton(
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
