import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'format.dart';
import 'models.dart';
import 'product_image_preview.dart';
import 'product_thumbnail.dart';
import 'stock_entry_dialog.dart';
import 'theme.dart';

Future<void> showProductSheet(
  BuildContext context,
  Product product, {
  required AppController controller,
}) {
  return _showSheet(
    context,
    child: _ProductSheet(product: product, controller: controller),
  );
}

Future<void> showFlowSheet(
  BuildContext context, {
  required InventoryFlow flow,
  required Product? product,
}) {
  return _showSheet(
    context,
    child: _FlowSheet(flow: flow, product: product),
  );
}

Future<void> _showSheet(BuildContext context, {required Widget child}) {
  return showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierLabel: '关闭详情',
    barrierColor: const Color(0x730B1B33),
    transitionDuration: const Duration(milliseconds: 180),
    pageBuilder: (context, animation, secondaryAnimation) {
      return Align(
        alignment: Alignment.centerRight,
        child: FractionallySizedBox(
          heightFactor: 1,
          child: Material(color: Colors.transparent, child: child),
        ),
      );
    },
    transitionBuilder: (context, animation, secondaryAnimation, child) {
      final curved = CurvedAnimation(
        parent: animation,
        curve: Curves.easeOutCubic,
      );
      return SlideTransition(
        position: Tween<Offset>(
          begin: const Offset(1, 0),
          end: Offset.zero,
        ).animate(curved),
        child: child,
      );
    },
  );
}

class _SheetFrame extends StatelessWidget {
  const _SheetFrame({
    required this.title,
    required this.subtitle,
    required this.child,
  });

  final String title;
  final String subtitle;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 520,
      decoration: const BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.horizontal(left: Radius.circular(14)),
        boxShadow: [
          BoxShadow(
            color: Color(0x33000000),
            blurRadius: 34,
            offset: Offset(-8, 0),
          ),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.fromLTRB(24, 20, 16, 16),
            decoration: const BoxDecoration(
              color: AppColors.surface,
              border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: const TextStyle(
                          fontSize: 19,
                          fontWeight: FontWeight.w700,
                          color: AppColors.ink,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        subtitle,
                        style: const TextStyle(
                          fontSize: 11,
                          color: AppColors.faint,
                        ),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  tooltip: '关闭',
                  onPressed: () => Navigator.of(context).pop(),
                  icon: const Icon(
                    Icons.close_rounded,
                    size: 20,
                    color: AppColors.muted,
                  ),
                ),
              ],
            ),
          ),
          Expanded(child: child),
        ],
      ),
    );
  }
}

class _ProductSheet extends StatelessWidget {
  const _ProductSheet({required this.product, required this.controller});

  final Product product;
  final AppController controller;

  Future<void> _openEntry(BuildContext context, String type) async {
    final changed = await showStockEntryDialog(
      context,
      controller: controller,
      type: type,
      product: product,
    );
    if (changed != true || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    Navigator.of(context).pop();
    messenger.showSnackBar(
      SnackBar(
        content: Text(type == 'in' ? '入库已登记，库存已更新' : '出库已登记，库存已更新'),
        behavior: SnackBarBehavior.floating,
        width: 320,
        backgroundColor: AppColors.ink,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return _SheetFrame(
      title: '商品档案',
      subtitle: 'PRODUCT / STOCK DETAIL',
      child: Column(
        children: [
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(24, 20, 24, 24),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      ProductThumbnail(
                        controller: controller,
                        imageKey: product.image,
                        size: 64,
                        radius: 10,
                        fallbackIcon: Icons.inventory_2_outlined,
                        onTap: product.image.trim().isEmpty
                            ? null
                            : () => showProductImagePreview(
                                context,
                                controller: controller,
                                imageKey: product.image,
                              ),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              product.name,
                              style: const TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w700,
                                color: AppColors.ink,
                              ),
                            ),
                            const SizedBox(height: 3),
                            Text(
                              product.barcode.isEmpty ? '无条码' : product.barcode,
                              style: AppText.mono.copyWith(
                                color: AppColors.muted,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 22),
                  Row(
                    children: [
                      Expanded(
                        child: _Metric(
                          label: '当前库存',
                          value: formatQty(product.stock),
                          color: product.stock <= 0
                              ? AppColors.danger
                              : AppColors.ink,
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: _Metric(
                          label: '可用库存',
                          value: formatQty(product.available),
                          color: AppColors.ink,
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: _Metric(
                          label: '库存金额',
                          value: formatMoney(product.stockValue),
                          color: AppColors.brand,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 24),
                  const _SectionLabel('档案信息'),
                  const SizedBox(height: 8),
                  _KeyValue(
                    '商品分类',
                    product.category.isEmpty ? '未分类' : product.category,
                  ),
                  _KeyValue('供应商', product.supplierName ?? '未指定'),
                  _KeyValue('安全库存', formatQty(product.minStock)),
                  _KeyValue('锁定库存', formatQty(product.reserved)),
                  const SizedBox(height: 18),
                  const _SectionLabel('价格信息'),
                  const SizedBox(height: 8),
                  _KeyValue('成本价', formatMoney(product.costPrice)),
                  _KeyValue('零售价', formatMoney(product.retailPrice)),
                  _KeyValue(
                    '毛利',
                    formatMoney(product.retailPrice - product.costPrice),
                  ),
                  const SizedBox(height: 18),
                  const _SectionLabel('库存状态'),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      _StatusPill(product: product),
                      const SizedBox(width: 10),
                      Text(
                        product.stock <= 0
                            ? '当前无可用库存，建议尽快补货。'
                            : (product.isLowStock
                                  ? '低于安全库存，请安排补货。'
                                  : '库存水平正常。'),
                        style: const TextStyle(
                          fontSize: 11.5,
                          color: AppColors.muted,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          _ProductActions(
            onClose: () => Navigator.of(context).pop(),
            onInbound: () => _openEntry(context, 'in'),
            onOutbound: () => _openEntry(context, 'out'),
          ),
        ],
      ),
    );
  }
}

class _FlowSheet extends StatelessWidget {
  const _FlowSheet({required this.flow, required this.product});

  final InventoryFlow flow;
  final Product? product;

  @override
  Widget build(BuildContext context) {
    final inbound = flow.isInbound;
    return _SheetFrame(
      title: '流水详情',
      subtitle: 'INVENTORY MOVEMENT',
      child: Column(
        children: [
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(24, 20, 24, 24),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Container(
                    padding: const EdgeInsets.fromLTRB(18, 18, 18, 16),
                    decoration: BoxDecoration(
                      color: inbound
                          ? AppColors.successSoft
                          : AppColors.dangerSoft,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          inbound
                              ? Icons.south_west_rounded
                              : Icons.north_east_rounded,
                          size: 30,
                          color: inbound ? AppColors.success : AppColors.danger,
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                inbound ? '入库' : '出库',
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                  color: inbound
                                      ? AppColors.success
                                      : AppColors.danger,
                                ),
                              ),
                              const SizedBox(height: 3),
                              Text(
                                '${inbound ? '+' : '-'}${formatQty(flow.quantity)}',
                                style: TextStyle(
                                  fontSize: 28,
                                  fontWeight: FontWeight.w700,
                                  height: 1,
                                  color: inbound
                                      ? AppColors.success
                                      : AppColors.danger,
                                ),
                              ),
                            ],
                          ),
                        ),
                        Text(
                          formatShortDate(flow.date),
                          style: const TextStyle(
                            fontSize: 10.5,
                            color: AppColors.muted,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 20),
                  Text(
                    flow.productName.isNotEmpty
                        ? flow.productName
                        : (product?.name ?? '未知商品'),
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: AppColors.ink,
                    ),
                  ),
                  if (product != null) ...[
                    const SizedBox(height: 3),
                    Text(
                      product!.barcode.isEmpty ? '无条码' : product!.barcode,
                      style: AppText.mono.copyWith(color: AppColors.muted),
                    ),
                  ],
                  const SizedBox(height: 22),
                  const _SectionLabel('单据信息'),
                  const SizedBox(height: 8),
                  _KeyValue('来源类型', sourceLabel(flow.sourceType)),
                  _KeyValue(
                    '来源单号',
                    flow.sourceNumber?.isNotEmpty == true
                        ? '#${flow.sourceNumber}'
                        : '—',
                  ),
                  _KeyValue('单位成本', formatMoney(flow.unitCost)),
                  _KeyValue('成本金额', formatMoney(flow.costAmount)),
                  _KeyValue(
                    '经手人',
                    flow.operatorName.isEmpty ? '系统' : flow.operatorName,
                  ),
                  _KeyValue('发生时间', formatDate(flow.date)),
                  const SizedBox(height: 18),
                  const _SectionLabel('当前库存'),
                  const SizedBox(height: 8),
                  _KeyValue(
                    '商品库存',
                    product == null ? '未加载' : formatQty(product!.stock),
                  ),
                  _KeyValue(
                    '可用库存',
                    product == null ? '未加载' : formatQty(product!.available),
                  ),
                  const SizedBox(height: 18),
                  const _SectionLabel('备注'),
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: AppColors.surfaceAlt,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: AppColors.borderSoft),
                    ),
                    child: Text(
                      flow.note?.isNotEmpty == true ? flow.note! : '无备注',
                      style: const TextStyle(
                        fontSize: 12,
                        color: AppColors.ink2,
                        height: 1.55,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
          _SheetFooter(
            text: '流水 ID ${flow.id}',
            onClose: () => Navigator.of(context).pop(),
          ),
        ],
      ),
    );
  }
}

class _Metric extends StatelessWidget {
  const _Metric({
    required this.label,
    required this.value,
    required this.color,
  });

  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 11),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
          ),
          const SizedBox(height: 5),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              value,
              style: TextStyle(
                fontSize: 17,
                fontWeight: FontWeight.w700,
                color: color,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _SectionLabel extends StatelessWidget {
  const _SectionLabel(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Text(
      text,
      style: const TextStyle(
        fontSize: 10.5,
        fontWeight: FontWeight.w700,
        color: AppColors.faint,
        letterSpacing: 1.2,
      ),
    );
  }
}

class _KeyValue extends StatelessWidget {
  const _KeyValue(this.keyText, this.value);

  final String keyText;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 92,
            child: Text(
              keyText,
              style: const TextStyle(fontSize: 11.5, color: AppColors.muted),
            ),
          ),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: const TextStyle(
                fontSize: 12,
                color: AppColors.ink2,
                height: 1.45,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.product});

  final Product product;

  @override
  Widget build(BuildContext context) {
    final critical = product.stock <= 0;
    final low = product.isLowStock;
    final color = critical
        ? AppColors.danger
        : (low ? AppColors.warning : AppColors.success);
    final bg = critical
        ? AppColors.dangerSoft
        : (low ? AppColors.warningSoft : AppColors.successSoft);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(5),
      ),
      child: Text(
        critical ? '缺货' : (low ? '库存偏低' : '库存正常'),
        style: TextStyle(
          fontSize: 10.5,
          color: color,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

class _ProductActions extends StatelessWidget {
  const _ProductActions({
    required this.onClose,
    required this.onInbound,
    required this.onOutbound,
  });

  final VoidCallback onClose;
  final VoidCallback onInbound;
  final VoidCallback onOutbound;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 12, 18, 14),
      decoration: const BoxDecoration(
        color: AppColors.surfaceAlt,
        border: Border(top: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          const Expanded(
            child: Text(
              '库存数量以 ERP 实时数据为准',
              style: TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ),
          const SizedBox(width: 8),
          OutlinedButton(onPressed: onClose, child: const Text('关闭')),
          const SizedBox(width: 8),
          OutlinedButton.icon(
            onPressed: onOutbound,
            style: OutlinedButton.styleFrom(
              foregroundColor: AppColors.danger,
              side: const BorderSide(color: Color(0xFFEFC7C7)),
            ),
            icon: const Icon(Icons.north_east_rounded, size: 15),
            label: const Text('出库'),
          ),
          const SizedBox(width: 8),
          FilledButton.icon(
            onPressed: onInbound,
            style: FilledButton.styleFrom(
              backgroundColor: AppColors.success,
              minimumSize: const Size(0, 44),
              padding: const EdgeInsets.symmetric(horizontal: 14),
            ),
            icon: const Icon(Icons.south_west_rounded, size: 15),
            label: const Text('入库'),
          ),
        ],
      ),
    );
  }
}

class _SheetFooter extends StatelessWidget {
  const _SheetFooter({required this.text, required this.onClose});

  final String text;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 12, 24, 14),
      decoration: const BoxDecoration(
        color: AppColors.surfaceAlt,
        border: Border(top: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              text,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ),
          const SizedBox(width: 12),
          OutlinedButton(onPressed: onClose, child: const Text('关闭')),
        ],
      ),
    );
  }
}
