import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'detail_sheet.dart';
import 'format.dart';
import 'models.dart';
import 'stock_entry_dialog.dart';
import 'theme.dart';

class InventoryView extends StatefulWidget {
  const InventoryView({super.key, required this.controller});

  final AppController controller;

  @override
  State<InventoryView> createState() => _InventoryViewState();
}

class _InventoryViewState extends State<InventoryView> {
  final TextEditingController _search = TextEditingController();
  final ScrollController _productScroll = ScrollController();
  final ScrollController _flowScroll = ScrollController();
  final Set<String> _selected = {};
  String _query = '';
  int _tab = 0;

  @override
  void initState() {
    super.initState();
    _search.addListener(_onSearch);
  }

  void _onSearch() {
    final value = _search.text.trim();
    if (value == _query) return;
    setState(() => _query = value);
    if (_productScroll.hasClients) _productScroll.jumpTo(0);
  }

  @override
  void dispose() {
    _search.removeListener(_onSearch);
    _search.dispose();
    _productScroll.dispose();
    _flowScroll.dispose();
    super.dispose();
  }

  List<Product> get _filtered {
    if (_query.isEmpty) return widget.controller.products;
    final lower = _query.toLowerCase();
    return widget.controller.products.where((product) {
      return product.name.toLowerCase().contains(lower) ||
          product.barcode.toLowerCase().contains(lower) ||
          product.category.toLowerCase().contains(lower);
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    final controller = widget.controller;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            _WorkspaceTab(
              icon: Icons.inventory_2_outlined,
              label: '库存总览',
              count: _filtered.length,
              active: _tab == 0,
              onTap: () => setState(() => _tab = 0),
            ),
            const SizedBox(width: 8),
            _WorkspaceTab(
              icon: Icons.swap_vert_rounded,
              label: '出入库流水',
              count: controller.flowPage.count,
              active: _tab == 1,
              onTap: () => setState(() => _tab = 1),
            ),
            const Spacer(),
            Text(
              _tab == 0 ? '点击行打开商品档案' : '点击行打开流水详情',
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Expanded(child: _tab == 0 ? _buildProductCard() : _buildFlowCard()),
      ],
    );
  }

  Widget _buildProductCard() {
    final rows = _filtered;
    return _CardShell(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 14, 18, 13),
            child: Row(
              children: [
                const Text('库存总览', style: AppText.sectionTitle),
                const SizedBox(width: 10),
                _CountBadge('${formatInt(rows.length)} 项'),
                const Spacer(),
                _StockActionButton(
                  label: '入库',
                  icon: Icons.south_west_rounded,
                  color: AppColors.success,
                  soft: AppColors.successSoft,
                  onTap: () => _openStockEntry('in'),
                ),
                const SizedBox(width: 7),
                _StockActionButton(
                  label: '出库',
                  icon: Icons.north_east_rounded,
                  color: AppColors.danger,
                  soft: AppColors.dangerSoft,
                  onTap: () => _openStockEntry('out'),
                ),
                const SizedBox(width: 10),
                SizedBox(
                  width: 280,
                  height: 36,
                  child: TextField(
                    controller: _search,
                    style: const TextStyle(fontSize: 12.5),
                    decoration: const InputDecoration(
                      hintText: '搜索商品名、条码或分类',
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
              ],
            ),
          ),
          const Divider(height: 1),
          _ProductHeader(),
          Expanded(
            child: rows.isEmpty
                ? _EmptyBody(
                    loading: widget.controller.loading,
                    text: _query.isEmpty ? '暂无商品库存' : '没有匹配的商品',
                  )
                : Scrollbar(
                    controller: _productScroll,
                    thumbVisibility: true,
                    child: ListView.builder(
                      controller: _productScroll,
                      itemExtent: 50,
                      itemCount: rows.length,
                      itemBuilder: (context, index) {
                        final product = rows[index];
                        return _ProductRow(
                          product: product,
                          onTap: () => showProductSheet(
                            context,
                            product,
                            controller: widget.controller,
                          ),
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
            child: Text(
              '点击任意行查看商品档案与库存明细',
              style: TextStyle(
                fontSize: 10.5,
                color: AppColors.faint.withValues(alpha: 0.95),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildFlowCard() {
    final controller = widget.controller;
    final total = controller.flowPage.count;
    final allOnPage =
        controller.flows.isNotEmpty &&
        controller.flows.every((flow) => _selected.contains(flow.id));
    final someOnPage = controller.flows.any(
      (flow) => _selected.contains(flow.id),
    );

    return _CardShell(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 12, 18, 11),
            child: Row(
              children: [
                const Text('出入库流水', style: AppText.sectionTitle),
                const SizedBox(width: 10),
                _CountBadge('${formatInt(total)} 条'),
                const SizedBox(width: 10),
                _StockIconButton(
                  tooltip: '登记入库',
                  icon: Icons.south_west_rounded,
                  color: AppColors.success,
                  soft: AppColors.successSoft,
                  onTap: () => _openStockEntry('in'),
                ),
                const SizedBox(width: 5),
                _StockIconButton(
                  tooltip: '登记出库',
                  icon: Icons.north_east_rounded,
                  color: AppColors.danger,
                  soft: AppColors.dangerSoft,
                  onTap: () => _openStockEntry('out'),
                ),
                const Spacer(),
                if (_selected.isNotEmpty) ...[
                  InkWell(
                    onTap: () => setState(_selected.clear),
                    borderRadius: BorderRadius.circular(5),
                    child: Container(
                      height: 28,
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      decoration: BoxDecoration(
                        color: AppColors.brandSoft,
                        borderRadius: BorderRadius.circular(5),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(
                            Icons.check_box_rounded,
                            size: 14,
                            color: AppColors.brand,
                          ),
                          const SizedBox(width: 4),
                          Text(
                            '已选 ${_selected.length}',
                            style: const TextStyle(
                              fontSize: 10.5,
                              color: AppColors.brandDark,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          const SizedBox(width: 4),
                          const Icon(
                            Icons.close_rounded,
                            size: 12,
                            color: AppColors.brand,
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                ],
                _FilterChip(
                  label: '全部',
                  selected: controller.flowType == 'all',
                  onTap: () {
                    _selected.clear();
                    controller.setFlowType('all');
                  },
                ),
                const SizedBox(width: 6),
                _FilterChip(
                  label: '入库',
                  selected: controller.flowType == 'in',
                  onTap: () {
                    _selected.clear();
                    controller.setFlowType('in');
                  },
                ),
                const SizedBox(width: 6),
                _FilterChip(
                  label: '出库',
                  selected: controller.flowType == 'out',
                  onTap: () {
                    _selected.clear();
                    controller.setFlowType('out');
                  },
                ),
                const SizedBox(width: 12),
                _FlowPager(
                  page: controller.flowPage.page,
                  totalPages: controller.flowPage.totalPages,
                  size: controller.flowPage.size,
                  onPrev: () {
                    if (controller.flowPage.page <= 1) return;
                    _jumpFlow(controller.flowPage.page - 1);
                  },
                  onNext: () {
                    if (controller.flowPage.page >=
                        controller.flowPage.totalPages) {
                      return;
                    }
                    _jumpFlow(controller.flowPage.page + 1);
                  },
                  onSize: (size) {
                    controller.setFlowSize(size);
                    _scrollTop();
                  },
                ),
              ],
            ),
          ),
          if (controller.flowLoading)
            const LinearProgressIndicator(
              minHeight: 2,
              color: AppColors.brand,
              backgroundColor: AppColors.brandSoft,
            )
          else
            const SizedBox(height: 2),
          const Divider(height: 1),
          _FlowHeader(
            allSelected: allOnPage,
            someSelected: someOnPage,
            onSelectAll: (value) {
              setState(() {
                if (value == true) {
                  _selected.addAll(controller.flows.map((flow) => flow.id));
                } else {
                  _selected.removeAll(controller.flows.map((flow) => flow.id));
                }
              });
            },
          ),
          const Divider(height: 1),
          Expanded(
            child: controller.flows.isEmpty
                ? _EmptyBody(
                    loading: controller.flowLoading,
                    text: controller.flowType == 'all'
                        ? '暂无出入库流水'
                        : '当前筛选下没有流水',
                  )
                : Scrollbar(
                    controller: _flowScroll,
                    thumbVisibility: true,
                    child: ListView.builder(
                      controller: _flowScroll,
                      itemExtent: 50,
                      itemCount: controller.flows.length,
                      itemBuilder: (context, index) {
                        final flow = controller.flows[index];
                        final product = controller.productFor(flow);
                        return _FlowRow(
                          flow: flow,
                          product: product,
                          selected: _selected.contains(flow.id),
                          onSelect: (value) {
                            setState(() {
                              if (value == true) {
                                _selected.add(flow.id);
                              } else {
                                _selected.remove(flow.id);
                              }
                            });
                          },
                          onTap: () => showFlowSheet(
                            context,
                            flow: flow,
                            product: product,
                          ),
                        );
                      },
                    ),
                  ),
          ),
        ],
      ),
    );
  }

  Future<void> _openStockEntry(String type, {Product? product}) async {
    final changed = await showStockEntryDialog(
      context,
      controller: widget.controller,
      type: type,
      product: product,
    );
    if (!mounted || changed != true) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(type == 'in' ? '入库已登记，库存已更新' : '出库已登记，库存已更新'),
        behavior: SnackBarBehavior.floating,
        width: 320,
        backgroundColor: AppColors.ink,
      ),
    );
  }

  void _jumpFlow(int page) {
    widget.controller.goToFlowPage(page);
    _scrollTop();
  }

  void _scrollTop() {
    if (_flowScroll.hasClients) {
      _flowScroll.animateTo(
        0,
        duration: const Duration(milliseconds: 180),
        curve: Curves.easeOut,
      );
    }
  }
}

class _CardShell extends StatelessWidget {
  const _CardShell({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: child,
    );
  }
}

class _StockActionButton extends StatelessWidget {
  const _StockActionButton({
    required this.label,
    required this.icon,
    required this.color,
    required this.soft,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final Color color;
  final Color soft;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: soft,
      borderRadius: BorderRadius.circular(6),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(6),
        child: Container(
          height: 34,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: color.withValues(alpha: 0.28)),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 13, color: color),
              const SizedBox(width: 5),
              Text(
                label,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                  color: color,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _StockIconButton extends StatelessWidget {
  const _StockIconButton({
    required this.tooltip,
    required this.icon,
    required this.color,
    required this.soft,
    required this.onTap,
  });

  final String tooltip;
  final IconData icon;
  final Color color;
  final Color soft;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: tooltip,
      child: Material(
        color: soft,
        borderRadius: BorderRadius.circular(6),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(6),
          child: Container(
            width: 31,
            height: 29,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(6),
              border: Border.all(color: color.withValues(alpha: 0.28)),
            ),
            child: Icon(icon, size: 14, color: color),
          ),
        ),
      ),
    );
  }
}

class _WorkspaceTab extends StatelessWidget {
  const _WorkspaceTab({
    required this.icon,
    required this.label,
    required this.count,
    required this.active,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final int count;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final fg = active ? Colors.white : AppColors.ink2;
    return Material(
      color: active ? AppColors.brand : AppColors.surface,
      borderRadius: BorderRadius.circular(8),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(8),
        child: Container(
          height: 40,
          padding: const EdgeInsets.symmetric(horizontal: 13),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(8),
            border: Border.all(
              color: active ? AppColors.brand : AppColors.border,
            ),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 16, color: fg),
              const SizedBox(width: 7),
              Text(
                label,
                style: TextStyle(
                  fontSize: 12,
                  color: fg,
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(width: 7),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                decoration: BoxDecoration(
                  color: active
                      ? Colors.white.withValues(alpha: 0.18)
                      : AppColors.surfaceAlt,
                  borderRadius: BorderRadius.circular(4),
                ),
                child: Text(
                  formatInt(count),
                  style: TextStyle(
                    fontSize: 10,
                    color: active ? Colors.white : AppColors.muted,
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

class _CountBadge extends StatelessWidget {
  const _CountBadge(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: AppColors.brandSoft,
        borderRadius: BorderRadius.circular(5),
      ),
      child: Text(
        text,
        style: const TextStyle(
          fontSize: 10.5,
          color: AppColors.brand,
          fontWeight: FontWeight.w600,
        ),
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
          padding: const EdgeInsets.symmetric(horizontal: 12),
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
              fontSize: 11.5,
              color: selected ? Colors.white : AppColors.ink2,
              fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
            ),
          ),
        ),
      ),
    );
  }
}

class _ProductHeader extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    return Container(
      height: 40,
      color: AppColors.surfaceAlt,
      child: Row(
        children: const [
          _HeaderCell('商品', flex: 4, left: 18),
          _HeaderCell('条码', flex: 2),
          _HeaderCell('库存', flex: 1, align: TextAlign.right),
          _HeaderCell('可用', flex: 1, align: TextAlign.right),
          _HeaderCell('成本价', flex: 1, align: TextAlign.right),
          _HeaderCell('零售价', flex: 1, align: TextAlign.right),
          _HeaderCell('库存金额', flex: 1, align: TextAlign.right),
          _HeaderCell('状态', flex: 1, align: TextAlign.center, right: 18),
        ],
      ),
    );
  }
}

class _HeaderCell extends StatelessWidget {
  const _HeaderCell(
    this.text, {
    required this.flex,
    this.align = TextAlign.left,
    this.left = 0,
    this.right = 0,
  });

  final String text;
  final int flex;
  final TextAlign align;
  final double left;
  final double right;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      flex: flex,
      child: Padding(
        padding: EdgeInsets.only(left: left, right: right),
        child: Text(
          text,
          textAlign: align,
          style: const TextStyle(
            fontSize: 11,
            color: AppColors.muted,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
    );
  }
}

class _ProductRow extends StatelessWidget {
  const _ProductRow({required this.product, required this.onTap});

  final Product product;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        hoverColor: const Color(0xFFF4F8FF),
        child: Container(
          decoration: const BoxDecoration(
            border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
          ),
          child: Row(
            children: [
              Expanded(
                flex: 4,
                child: Padding(
                  padding: const EdgeInsets.only(left: 18),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        product.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 12.5,
                          color: AppColors.ink,
                          height: 1.2,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        product.category.isEmpty ? '未分类' : product.category,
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
              ),
              Expanded(
                flex: 2,
                child: Text(
                  product.barcode.isEmpty ? '—' : product.barcode,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppText.mono.copyWith(fontSize: 11),
                ),
              ),
              Expanded(
                flex: 1,
                child: Text(
                  formatQty(product.stock),
                  textAlign: TextAlign.right,
                  style: AppText.number.copyWith(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: product.stock <= 0
                        ? AppColors.danger
                        : AppColors.ink,
                  ),
                ),
              ),
              Expanded(
                flex: 1,
                child: Text(
                  formatQty(product.available),
                  textAlign: TextAlign.right,
                  style: AppText.number.copyWith(fontSize: 12),
                ),
              ),
              Expanded(
                flex: 1,
                child: Text(
                  formatMoney(product.costPrice),
                  textAlign: TextAlign.right,
                  style: AppText.number.copyWith(fontSize: 11.5),
                ),
              ),
              Expanded(
                flex: 1,
                child: Text(
                  formatMoney(product.retailPrice),
                  textAlign: TextAlign.right,
                  style: AppText.number.copyWith(fontSize: 11.5),
                ),
              ),
              Expanded(
                flex: 1,
                child: Text(
                  formatMoney(product.stockValue),
                  textAlign: TextAlign.right,
                  style: AppText.number.copyWith(
                    fontSize: 11.5,
                    color: AppColors.ink2,
                  ),
                ),
              ),
              Expanded(
                flex: 1,
                child: Padding(
                  padding: const EdgeInsets.only(right: 18),
                  child: Align(
                    alignment: Alignment.center,
                    child: _StockTag(product: product),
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

class _StockTag extends StatelessWidget {
  const _StockTag({required this.product});

  final Product product;

  @override
  Widget build(BuildContext context) {
    final low = product.isLowStock;
    final critical = product.stock <= 0;
    final color = critical
        ? AppColors.danger
        : low
        ? AppColors.warning
        : AppColors.success;
    final bg = critical
        ? AppColors.dangerSoft
        : low
        ? AppColors.warningSoft
        : AppColors.successSoft;
    final text = critical ? '缺货' : (low ? '偏低' : '正常');
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(5),
      ),
      child: Text(
        text,
        style: TextStyle(
          fontSize: 10,
          color: color,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

class _FlowHeader extends StatelessWidget {
  const _FlowHeader({
    required this.allSelected,
    required this.someSelected,
    required this.onSelectAll,
  });

  final bool allSelected;
  final bool someSelected;
  final ValueChanged<bool?> onSelectAll;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 40,
      color: AppColors.surfaceAlt,
      child: Row(
        children: [
          SizedBox(
            width: 44,
            child: Center(
              child: Checkbox(
                tristate: true,
                value: allSelected ? true : (someSelected ? null : false),
                onChanged: onSelectAll,
              ),
            ),
          ),
          const SizedBox(
            width: 74,
            child: Text(
              '方向',
              style: TextStyle(
                fontSize: 11,
                color: AppColors.muted,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const Expanded(
            flex: 3,
            child: Text(
              '商品',
              style: TextStyle(
                fontSize: 11,
                color: AppColors.muted,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(
            width: 146,
            child: Text(
              '来源单据',
              style: TextStyle(
                fontSize: 11,
                color: AppColors.muted,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(
            width: 90,
            child: Text(
              '数量',
              textAlign: TextAlign.right,
              style: TextStyle(
                fontSize: 11,
                color: AppColors.muted,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(
            width: 96,
            child: Padding(
              padding: EdgeInsets.only(right: 12),
              child: Text(
                '单位成本',
                textAlign: TextAlign.right,
                style: TextStyle(
                  fontSize: 11,
                  color: AppColors.muted,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
          const SizedBox(
            width: 132,
            child: Text(
              '发生时间',
              style: TextStyle(
                fontSize: 11,
                color: AppColors.muted,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(
            width: 104,
            child: Text(
              '经手人',
              style: TextStyle(
                fontSize: 11,
                color: AppColors.muted,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(width: 18),
        ],
      ),
    );
  }
}

class _FlowRow extends StatelessWidget {
  const _FlowRow({
    required this.flow,
    required this.product,
    required this.selected,
    required this.onSelect,
    required this.onTap,
  });

  final InventoryFlow flow;
  final Product? product;
  final bool selected;
  final ValueChanged<bool?> onSelect;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final name = flow.productName.isNotEmpty
        ? flow.productName
        : (product?.name ?? '未知商品');
    return Material(
      color: selected
          ? AppColors.brandSoft.withValues(alpha: 0.55)
          : Colors.transparent,
      child: InkWell(
        onTap: onTap,
        hoverColor: const Color(0xFFF4F8FF),
        child: Container(
          decoration: const BoxDecoration(
            border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
          ),
          child: Row(
            children: [
              SizedBox(
                width: 44,
                child: Center(
                  child: Checkbox(value: selected, onChanged: onSelect),
                ),
              ),
              SizedBox(
                width: 74,
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: _DirectionTag(inbound: flow.isInbound),
                ),
              ),
              Expanded(
                flex: 3,
                child: Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 12.5,
                          color: AppColors.ink,
                          height: 1.2,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        flow.note?.isNotEmpty == true
                            ? flow.note!
                            : sourceLabel(flow.sourceType),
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
              ),
              SizedBox(
                width: 146,
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      sourceLabel(flow.sourceType),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 11,
                        color: AppColors.ink2,
                      ),
                    ),
                    if (flow.sourceNumber?.isNotEmpty == true)
                      Text(
                        '#${flow.sourceNumber}',
                        style: const TextStyle(
                          fontSize: 9.5,
                          color: AppColors.faint,
                        ),
                      ),
                  ],
                ),
              ),
              SizedBox(
                width: 90,
                child: Text(
                  '${flow.isInbound ? '+' : '-'}${formatQty(flow.quantity)}',
                  textAlign: TextAlign.right,
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: flow.isInbound
                        ? AppColors.success
                        : AppColors.danger,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
              SizedBox(
                width: 96,
                child: Text(
                  formatMoney(flow.unitCost),
                  textAlign: TextAlign.right,
                  style: AppText.number.copyWith(fontSize: 11),
                ),
              ),
              SizedBox(
                width: 132,
                child: Text(
                  formatDate(flow.date),
                  style: const TextStyle(
                    fontSize: 10.5,
                    color: AppColors.muted,
                  ),
                ),
              ),
              SizedBox(
                width: 104,
                child: Text(
                  flow.operatorName.isEmpty ? '系统' : flow.operatorName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 10.5, color: AppColors.ink2),
                ),
              ),
              const SizedBox(width: 18),
            ],
          ),
        ),
      ),
    );
  }
}

class _DirectionTag extends StatelessWidget {
  const _DirectionTag({required this.inbound});

  final bool inbound;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: inbound ? AppColors.successSoft : AppColors.dangerSoft,
        borderRadius: BorderRadius.circular(5),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            inbound ? Icons.south_west_rounded : Icons.north_east_rounded,
            size: 11,
            color: inbound ? AppColors.success : AppColors.danger,
          ),
          const SizedBox(width: 3),
          Text(
            inbound ? '入库' : '出库',
            style: TextStyle(
              fontSize: 10,
              color: inbound ? AppColors.success : AppColors.danger,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _FlowPager extends StatelessWidget {
  const _FlowPager({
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
          tooltip: '上一页',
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
          tooltip: '下一页',
          onTap: page < totalPages ? onNext : null,
        ),
      ],
    );
  }
}

class _PageButton extends StatelessWidget {
  const _PageButton({required this.icon, required this.tooltip, this.onTap});

  final IconData icon;
  final String tooltip;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: tooltip,
      child: Material(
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
