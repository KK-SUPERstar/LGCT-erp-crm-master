import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'detail_sheet.dart';
import 'format.dart';
import 'models.dart';
import 'product_editor_dialog.dart';
import 'product_thumbnail.dart';
import 'theme.dart';

class ProductView extends StatefulWidget {
  const ProductView({super.key, required this.controller, this.title = '商品管理'});

  final AppController controller;
  final String title;

  @override
  State<ProductView> createState() => _ProductViewState();
}

class _ProductViewState extends State<ProductView> {
  final TextEditingController _search = TextEditingController();
  final ScrollController _scroll = ScrollController();
  String _query = '';
  String _category = 'all';
  bool _lowOnly = false;
  int _page = 1;
  int _size = 10;

  @override
  void initState() {
    super.initState();
    _search.addListener(_onSearch);
  }

  void _onSearch() {
    final value = _search.text.trim();
    if (value == _query) return;
    setState(() {
      _query = value;
      _page = 1;
    });
    _scrollTop();
  }

  @override
  void dispose() {
    _search.removeListener(_onSearch);
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  List<Product> get _filtered {
    final lower = _query.toLowerCase();
    return widget.controller.products.where((product) {
      final matchQuery =
          lower.isEmpty ||
          product.name.toLowerCase().contains(lower) ||
          product.barcode.toLowerCase().contains(lower) ||
          product.category.toLowerCase().contains(lower);
      final matchCategory = _category == 'all' || product.category == _category;
      final matchLow = !_lowOnly || product.isLowStock;
      return matchQuery && matchCategory && matchLow;
    }).toList();
  }

  List<String> get _categories {
    final values = <String>{
      for (final product in widget.controller.products)
        if (product.category.trim().isNotEmpty) product.category,
    };
    final sorted = values.toList()
      ..sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));
    return sorted;
  }

  @override
  Widget build(BuildContext context) {
    final controller = widget.controller;
    final all = controller.products;
    final rows = _filtered;
    final totalPages = rows.isEmpty ? 1 : ((rows.length + _size - 1) ~/ _size);
    final page = _page.clamp(1, totalPages);
    final start = (page - 1) * _size;
    final visible = rows.skip(start).take(_size).toList();
    if (page != _page) _page = page;

    final categories = _categories;
    final categoryValue = categories.contains(_category) ? _category : 'all';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            _WorkspaceTab(
              icon: Icons.sell_outlined,
              label: '商品档案',
              count: rows.length,
              active: true,
              onTap: () {},
            ),
            const SizedBox(width: 8),
            Text(
              all.isEmpty
                  ? '暂无商品'
                  : '共 ${formatInt(all.length)} 个 SKU，${categories.length} 个分类',
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
            const Spacer(),
            Text(
              '点击行查看档案，右侧可直接编辑或删除',
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Expanded(
          child: _CardShell(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _buildTitleBar(rows.length),
                _buildFilterBar(
                  rows: rows,
                  categories: categories,
                  categoryValue: categoryValue,
                  page: page,
                  totalPages: totalPages,
                ),
                const Divider(height: 1),
                const _ProductHeader(),
                const Divider(height: 1),
                Expanded(
                  child: controller.loading && all.isEmpty
                      ? const _EmptyBody(loading: true, text: '正在加载商品')
                      : rows.isEmpty
                      ? _EmptyBody(
                          loading: false,
                          text: _query.isEmpty && !_lowOnly
                              ? '暂无商品档案'
                              : '当前筛选下没有商品',
                        )
                      : Scrollbar(
                          controller: _scroll,
                          thumbVisibility: true,
                          child: ListView.builder(
                            controller: _scroll,
                            itemExtent: 50,
                            itemCount: visible.length,
                            itemBuilder: (context, index) {
                              final product = visible[index];
                              return _ProductRow(
                                product: product,
                                controller: controller,
                                onTap: () => showProductSheet(
                                  context,
                                  product,
                                  controller: controller,
                                ),
                                onEdit: () => _openEditor(product),
                                onDelete: () => _confirmDelete(product),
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
                    _lowOnly
                        ? '正在查看低库存商品；库存为 0 的商品无法直接删除'
                        : '商品档案与仓库管理共用同一份 ERP 数据',
                    style: TextStyle(
                      fontSize: 10.5,
                      color: AppColors.faint.withValues(alpha: 0.95),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildTitleBar(int filteredCount) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 13, 18, 9),
      child: Row(
        children: [
          Text(widget.title, style: AppText.sectionTitle),
          const SizedBox(width: 10),
          _CountBadge('${formatInt(filteredCount)} 项'),
          const Spacer(),
          FilledButton.icon(
            onPressed: () => _openEditor(null),
            style: FilledButton.styleFrom(
              minimumSize: const Size(0, 34),
              padding: const EdgeInsets.symmetric(horizontal: 12),
            ),
            icon: const Icon(Icons.add_rounded, size: 17),
            label: const Text('新增商品'),
          ),
        ],
      ),
    );
  }

  Widget _buildFilterBar({
    required List<Product> rows,
    required List<String> categories,
    required String categoryValue,
    required int page,
    required int totalPages,
  }) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 0, 18, 10),
      child: Row(
        children: [
          SizedBox(
            width: 300,
            height: 34,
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
          const SizedBox(width: 10),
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
                value: categoryValue,
                isDense: true,
                style: const TextStyle(fontSize: 11.5, color: AppColors.ink2),
                items: [
                  const DropdownMenuItem(value: 'all', child: Text('全部分类')),
                  for (final category in categories)
                    DropdownMenuItem(value: category, child: Text(category)),
                ],
                onChanged: (value) {
                  if (value == null) return;
                  setState(() {
                    _category = value;
                    _page = 1;
                  });
                  _scrollTop();
                },
              ),
            ),
          ),
          const SizedBox(width: 8),
          _FilterChip(
            label: '低库存',
            selected: _lowOnly,
            onTap: () {
              setState(() {
                _lowOnly = !_lowOnly;
                _page = 1;
              });
              _scrollTop();
            },
          ),
          const Spacer(),
          _Pager(
            page: page,
            totalPages: totalPages,
            size: _size,
            onPrev: () {
              if (page <= 1) return;
              setState(() => _page = page - 1);
              _scrollTop();
            },
            onNext: () {
              if (page >= totalPages) return;
              setState(() => _page = page + 1);
              _scrollTop();
            },
            onSize: (size) {
              setState(() {
                _size = size;
                _page = 1;
              });
              _scrollTop();
            },
          ),
        ],
      ),
    );
  }

  Future<void> _openEditor(Product? product) async {
    final result = await showProductEditorDialog(
      context,
      controller: widget.controller,
      product: product,
    );
    if (!mounted || result == null || !result.ok) return;
    _page = 1;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(result.message),
        behavior: SnackBarBehavior.floating,
        width: 380,
        backgroundColor: AppColors.ink,
      ),
    );
  }

  Future<void> _confirmDelete(Product product) async {
    if (product.stock > 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            '「${product.name}」当前库存 ${formatQty(product.stock)}，请先清零后再删除',
          ),
          behavior: SnackBarBehavior.floating,
          width: 400,
          backgroundColor: AppColors.ink,
        ),
      );
      return;
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) {
        return AlertDialog(
          title: const Row(
            children: [
              Icon(
                Icons.delete_outline_rounded,
                size: 20,
                color: AppColors.danger,
              ),
              SizedBox(width: 8),
              Text('删除商品'),
            ],
          ),
          content: Text(
            '确定删除「${product.name}」？\n\n'
            '删除后商品会从商品档案和库存总览中移除，历史出入库流水仍会保留。',
            style: const TextStyle(height: 1.6),
          ),
          actions: [
            OutlinedButton(
              onPressed: () => Navigator.of(context).pop(false),
              child: const Text('取消'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(context).pop(true),
              style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
              child: const Text('删除'),
            ),
          ],
        );
      },
    );
    if (confirmed != true || !mounted) return;

    final result = await widget.controller.deleteProduct(product);
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(result.message),
        behavior: SnackBarBehavior.floating,
        width: 360,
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
  const _ProductHeader();

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 40,
      color: AppColors.surfaceAlt,
      child: Row(
        children: const [
          _HeaderCell('商品', flex: 4, left: 18),
          _HeaderCell('条码', flex: 2),
          _HeaderCell('分类', flex: 1.4),
          _HeaderCell('单位', flex: 0.7, align: TextAlign.center),
          _HeaderCell('库存', flex: 1, align: TextAlign.right),
          _HeaderCell('成本价', flex: 1, align: TextAlign.right),
          _HeaderCell('零售价', flex: 1, align: TextAlign.right),
          _HeaderCell('安全库存', flex: 1, align: TextAlign.right),
          _HeaderCell('状态', flex: 1, align: TextAlign.center),
          SizedBox(
            width: 104,
            child: Padding(
              padding: EdgeInsets.only(right: 14),
              child: Text(
                '操作',
                textAlign: TextAlign.right,
                style: TextStyle(
                  fontSize: 11,
                  color: AppColors.muted,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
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
  });

  final String text;
  final double flex;
  final TextAlign align;
  final double left;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      flex: (flex * 10).round(),
      child: Padding(
        padding: EdgeInsets.only(left: left),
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
  const _ProductRow({
    required this.product,
    required this.controller,
    required this.onTap,
    required this.onEdit,
    required this.onDelete,
  });

  final Product product;
  final AppController controller;
  final VoidCallback onTap;
  final VoidCallback onEdit;
  final VoidCallback onDelete;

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
                flex: 40,
                child: Padding(
                  padding: const EdgeInsets.only(left: 18, right: 8),
                  child: Row(
                    children: [
                      ProductThumbnail(
                        controller: controller,
                        imageKey: product.image,
                        size: 34,
                        radius: 6,
                      ),
                      const SizedBox(width: 9),
                      Expanded(
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Flexible(
                                  child: Text(
                                    product.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      fontSize: 12.5,
                                      color: AppColors.ink,
                                      height: 1.2,
                                    ),
                                  ),
                                ),
                                if (product.auditStatus == 'pending') ...[
                                  const SizedBox(width: 5),
                                  const _PendingPriceTag(),
                                ],
                              ],
                            ),
                            const SizedBox(height: 2),
                            Text(
                              product.description.isEmpty
                                  ? '库存 ${formatQty(product.stock)} ${product.unit}'
                                  : product.description,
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
                    ],
                  ),
                ),
              ),
              Expanded(
                flex: 20,
                child: Text(
                  product.barcode.isEmpty ? '—' : product.barcode,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppText.mono.copyWith(fontSize: 10.5),
                ),
              ),
              Expanded(
                flex: 14,
                child: Text(
                  product.category.isEmpty ? '未分类' : product.category,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 10.5, color: AppColors.ink2),
                ),
              ),
              Expanded(
                flex: 7,
                child: Text(
                  product.unit,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    fontSize: 10.5,
                    color: AppColors.muted,
                  ),
                ),
              ),
              Expanded(
                flex: 10,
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
                flex: 10,
                child: Text(
                  formatMoney(product.costPrice),
                  textAlign: TextAlign.right,
                  style: AppText.number.copyWith(fontSize: 11.5),
                ),
              ),
              Expanded(
                flex: 10,
                child: Text(
                  formatMoney(product.retailPrice),
                  textAlign: TextAlign.right,
                  style: AppText.number.copyWith(fontSize: 11.5),
                ),
              ),
              Expanded(
                flex: 10,
                child: Text(
                  formatQty(product.minStock),
                  textAlign: TextAlign.right,
                  style: AppText.number.copyWith(fontSize: 11),
                ),
              ),
              Expanded(
                flex: 10,
                child: Align(
                  alignment: Alignment.center,
                  child: _StockTag(product: product),
                ),
              ),
              SizedBox(
                width: 104,
                child: Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      _RowAction(
                        tooltip: '编辑商品',
                        icon: Icons.edit_outlined,
                        color: AppColors.brand,
                        onTap: onEdit,
                      ),
                      const SizedBox(width: 2),
                      _RowAction(
                        tooltip: '删除商品',
                        icon: Icons.delete_outline_rounded,
                        color: AppColors.danger,
                        onTap: onDelete,
                      ),
                    ],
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

class _PendingPriceTag extends StatelessWidget {
  const _PendingPriceTag();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
      decoration: BoxDecoration(
        color: AppColors.warningSoft,
        borderRadius: BorderRadius.circular(4),
      ),
      child: const Text(
        '价格待审',
        style: TextStyle(
          fontSize: 8.5,
          color: AppColors.warning,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

class _RowAction extends StatelessWidget {
  const _RowAction({
    required this.tooltip,
    required this.icon,
    required this.color,
    required this.onTap,
  });

  final String tooltip;
  final IconData icon;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: tooltip,
      child: Material(
        color: Colors.transparent,
        borderRadius: BorderRadius.circular(5),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(5),
          hoverColor: color.withValues(alpha: 0.08),
          child: SizedBox(
            width: 32,
            height: 30,
            child: Icon(icon, size: 16, color: color),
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
    final critical = product.stock <= 0;
    final low = product.isLowStock;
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
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(5),
      ),
      child: Text(
        critical ? '缺货' : (low ? '偏低' : '正常'),
        style: TextStyle(
          fontSize: 10,
          color: color,
          fontWeight: FontWeight.w600,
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
