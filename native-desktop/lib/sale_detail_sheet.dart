import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'format.dart';
import 'models.dart';
import 'theme.dart';

Future<MutationResult?> showSaleDetailSheet(
  BuildContext context, {
  required Sale sale,
  required AppController controller,
}) {
  return showGeneralDialog<MutationResult>(
    context: context,
    barrierDismissible: true,
    barrierLabel: '关闭销售单',
    barrierColor: const Color(0x730B1B33),
    transitionDuration: const Duration(milliseconds: 180),
    pageBuilder: (context, animation, secondaryAnimation) {
      return Align(
        alignment: Alignment.centerRight,
        child: FractionallySizedBox(
          heightFactor: 1,
          child: Material(
            color: Colors.transparent,
            child: _SaleSheet(sale: sale, controller: controller),
          ),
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

class _SaleSheet extends StatefulWidget {
  const _SaleSheet({required this.sale, required this.controller});

  final Sale sale;
  final AppController controller;

  @override
  State<_SaleSheet> createState() => _SaleSheetState();
}

class _SaleSheetState extends State<_SaleSheet> {
  bool _busy = false;
  String _error = '';

  Sale get _sale => widget.sale;

  Future<void> _finish(MutationResult result) async {
    if (!mounted) return;
    if (!result.ok) {
      setState(() {
        _busy = false;
        _error = result.message;
      });
      return;
    }
    Navigator.of(context).pop(result);
  }

  Future<void> _approvePrice() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('价格审核通过'),
        content: Text(
          '确认销售单 #${_sale.displayNumber} 的售价？\n\n'
          '通过后可进行出库确认，应收仍由财务确认和核销。',
          style: const TextStyle(height: 1.6),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('审核通过'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted || _busy) return;
    setState(() => _busy = true);
    final result = await widget.controller.auditSalePrice(
      _sale,
      status: 'approved',
    );
    await _finish(result);
  }

  Future<void> _rejectPrice() async {
    final note = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('驳回销售价格'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '销售单 #${_sale.displayNumber} 的价格将被标记为驳回。',
              style: const TextStyle(height: 1.5),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: note,
              autofocus: true,
              maxLines: 2,
              style: const TextStyle(fontSize: 12.5),
              decoration: const InputDecoration(hintText: '驳回原因（可选）'),
            ),
          ],
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
            child: const Text('确认驳回'),
          ),
        ],
      ),
    );
    final reason = note.text.trim();
    note.dispose();
    if (confirmed != true || !mounted || _busy) return;
    setState(() => _busy = true);
    final result = await widget.controller.auditSalePrice(
      _sale,
      status: 'rejected',
      note: reason,
    );
    await _finish(result);
  }

  Future<void> _deliver() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('确认出库'),
        content: Text(
          '确认销售单 #${_sale.displayNumber} 已发货？\n\n'
          '开单时库存已扣减，本次只更新出库状态，不重复扣库存。',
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
    if (confirmed != true || !mounted || _busy) return;
    setState(() => _busy = true);
    final result = await widget.controller.confirmSaleDelivery(_sale);
    await _finish(result);
  }

  Future<void> _delete() async {
    final paid = _sale.paidAmount > 0.005;
    if (paid) {
      setState(() => _error = '该销售单已有收款，需先在财务冲销收款后才能删除。');
      return;
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除销售单'),
        content: Text(
          '删除销售单 #${_sale.displayNumber} 会作废单据，'
          '并把本单已扣减的库存回补。\n\n'
          '如果库存已被后续业务占用，请先核对再操作。确定继续？',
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
      ),
    );
    if (confirmed != true || !mounted || _busy) return;
    setState(() => _busy = true);
    final result = await widget.controller.deleteSale(_sale);
    await _finish(result);
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 560,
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
          _header(),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(24, 20, 24, 20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _hero(),
                  const SizedBox(height: 16),
                  _metrics(),
                  const SizedBox(height: 22),
                  const _SectionLabel('销售明细'),
                  const SizedBox(height: 8),
                  _items(),
                  const SizedBox(height: 22),
                  const _SectionLabel('单据信息'),
                  const SizedBox(height: 6),
                  _keyValue(
                    '客户',
                    _sale.clientName.isEmpty ? '散客' : _sale.clientName,
                  ),
                  _keyValue('下单日期', formatDate(_sale.date)),
                  _keyValue('出库状态', _deliveryLabel),
                  _keyValue('价格审核', _priceAuditLabel),
                  _keyValue('应收状态', _receivableLabel),
                  _keyValue('收款状态', _paymentLabel),
                  if (_sale.priceAuditNote.isNotEmpty)
                    _keyValue('审价备注', _sale.priceAuditNote),
                  if (_sale.deliveryAt != null)
                    _keyValue('出库时间', formatDate(_sale.deliveryAt!)),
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
                      _sale.note.isEmpty ? '无备注' : _sale.note,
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
          _footer(),
        ],
      ),
    );
  }

  String get _deliveryLabel => switch (_sale.deliveryStatus) {
    'confirmed' => '已出库',
    _ => '待出库',
  };

  String get _priceAuditLabel => switch (_sale.priceAuditStatus) {
    'approved' => '已通过',
    'rejected' => '已驳回',
    _ => '待审核',
  };

  String get _receivableLabel => switch (_sale.receivableStatus) {
    'confirmed' => '已确认',
    'rejected' => '已驳回',
    _ => '待确认',
  };

  String get _paymentLabel => switch (_sale.paymentStatus) {
    'paid' => '已收款',
    'partial' => '部分收款',
    _ => '未收款',
  };

  Widget _header() {
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 20, 16, 16),
      decoration: const BoxDecoration(
        color: AppColors.surface,
        border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          const Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '销售单详情',
                  style: TextStyle(
                    fontSize: 19,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                SizedBox(height: 4),
                Text(
                  'SALES / ORDER DETAIL',
                  style: TextStyle(fontSize: 11, color: AppColors.faint),
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: '关闭',
            onPressed: _busy ? null : () => Navigator.of(context).pop(),
            icon: const Icon(
              Icons.close_rounded,
              size: 20,
              color: AppColors.muted,
            ),
          ),
        ],
      ),
    );
  }

  Widget _hero() {
    final delivery = _deliveryMeta;
    final audit = _priceAuditMeta;
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 15, 16, 14),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(9),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Row(
        children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: AppColors.brandSoft,
              borderRadius: BorderRadius.circular(9),
            ),
            child: const Icon(
              Icons.point_of_sale_outlined,
              size: 21,
              color: AppColors.brand,
            ),
          ),
          const SizedBox(width: 11),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '#${_sale.displayNumber}',
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  _sale.clientName.isEmpty ? '散客' : _sale.clientName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 11.5,
                    color: AppColors.muted,
                  ),
                ),
              ],
            ),
          ),
          _pill(delivery.$1, delivery.$2, delivery.$3),
          const SizedBox(width: 5),
          _pill(audit.$1, audit.$2, audit.$3),
        ],
      ),
    );
  }

  Widget _metrics() {
    return Row(
      children: [
        Expanded(
          child: _Metric(
            label: '销售金额',
            value: formatMoney(_sale.totalAmount),
            color: AppColors.ink,
          ),
        ),
        const SizedBox(width: 9),
        Expanded(
          child: _Metric(
            label: '销售毛利',
            value: formatMoney(_sale.grossProfit),
            color: _sale.grossProfit >= 0
                ? AppColors.success
                : AppColors.danger,
          ),
        ),
        const SizedBox(width: 9),
        Expanded(
          child: _Metric(
            label: '未收金额',
            value: formatMoney(_sale.openAmount),
            color: _sale.openAmount > 0.005
                ? AppColors.warning
                : AppColors.muted,
          ),
        ),
      ],
    );
  }

  Widget _items() {
    final items = _sale.items;
    if (items.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppColors.surfaceAlt,
          borderRadius: BorderRadius.circular(8),
        ),
        child: const Text(
          '无销售明细',
          style: TextStyle(fontSize: 11.5, color: AppColors.muted),
        ),
      );
    }
    return Container(
      decoration: BoxDecoration(
        border: Border.all(color: AppColors.borderSoft),
        borderRadius: BorderRadius.circular(8),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        children: [
          Container(
            height: 34,
            padding: const EdgeInsets.symmetric(horizontal: 11),
            color: AppColors.surfaceAlt,
            child: const Row(
              children: [
                Expanded(child: Text('商品', style: _tableHeader)),
                SizedBox(
                  width: 48,
                  child: Text(
                    '数量',
                    textAlign: TextAlign.right,
                    style: _tableHeader,
                  ),
                ),
                SizedBox(
                  width: 74,
                  child: Text(
                    '售价',
                    textAlign: TextAlign.right,
                    style: _tableHeader,
                  ),
                ),
                SizedBox(
                  width: 82,
                  child: Text(
                    '小计',
                    textAlign: TextAlign.right,
                    style: _tableHeader,
                  ),
                ),
              ],
            ),
          ),
          for (final item in items)
            Container(
              constraints: const BoxConstraints(minHeight: 44),
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
              decoration: const BoxDecoration(
                border: Border(top: BorderSide(color: AppColors.borderSoft)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          item.name.isEmpty ? '未知商品' : item.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 11.5,
                            color: AppColors.ink2,
                          ),
                        ),
                        Text(
                          '成本 ${formatMoney(item.costPrice)}',
                          style: const TextStyle(
                            fontSize: 9,
                            color: AppColors.faint,
                          ),
                        ),
                      ],
                    ),
                  ),
                  SizedBox(
                    width: 48,
                    child: Text(
                      formatQty(item.quantity),
                      textAlign: TextAlign.right,
                      style: AppText.number.copyWith(fontSize: 11),
                    ),
                  ),
                  SizedBox(
                    width: 74,
                    child: Text(
                      formatMoney(item.price),
                      textAlign: TextAlign.right,
                      style: AppText.number.copyWith(fontSize: 11),
                    ),
                  ),
                  SizedBox(
                    width: 82,
                    child: Text(
                      formatMoney(item.amount),
                      textAlign: TextAlign.right,
                      style: AppText.number.copyWith(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 9),
            decoration: const BoxDecoration(
              color: AppColors.surfaceAlt,
              border: Border(top: BorderSide(color: AppColors.border)),
            ),
            child: Row(
              children: [
                Text(
                  '${items.length} 条明细',
                  style: const TextStyle(
                    fontSize: 10.5,
                    color: AppColors.muted,
                  ),
                ),
                const Spacer(),
                Text(
                  formatMoney(_sale.totalAmount),
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _footer() {
    final canAudit =
        _sale.needsPriceAudit && widget.controller.canAction('approve');
    final canDeliver =
        !_sale.isCancelled &&
        !_sale.isDelivered &&
        _sale.priceAuditStatus == 'approved';
    final canDelete = !_sale.isCancelled && _sale.paidAmount <= 0.005;
    return Container(
      decoration: const BoxDecoration(
        color: AppColors.surfaceAlt,
        border: Border(top: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_error.isNotEmpty)
            Container(
              margin: const EdgeInsets.fromLTRB(18, 10, 18, 0),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: AppColors.dangerSoft,
                borderRadius: BorderRadius.circular(6),
              ),
              child: Text(
                _error,
                style: const TextStyle(
                  fontSize: 10.5,
                  color: AppColors.danger,
                  height: 1.4,
                ),
              ),
            ),
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 12, 18, 14),
            child: Row(
              children: [
                if (canDelete)
                  TextButton.icon(
                    onPressed: _busy ? null : _delete,
                    style: TextButton.styleFrom(
                      foregroundColor: AppColors.faint,
                    ),
                    icon: const Icon(Icons.delete_outline_rounded, size: 15),
                    label: const Text('删除', style: TextStyle(fontSize: 11)),
                  ),
                const Spacer(),
                OutlinedButton(
                  onPressed: _busy ? null : () => Navigator.of(context).pop(),
                  child: const Text('关闭'),
                ),
                if (canAudit) ...[
                  const SizedBox(width: 8),
                  OutlinedButton(
                    onPressed: _busy ? null : _rejectPrice,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppColors.danger,
                      side: const BorderSide(color: Color(0xFFEFC7C7)),
                    ),
                    child: const Text('驳回价格'),
                  ),
                  const SizedBox(width: 8),
                  FilledButton.icon(
                    onPressed: _busy ? null : _approvePrice,
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(0, 44),
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                    ),
                    icon: _busy
                        ? const SizedBox(
                            width: 15,
                            height: 15,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.price_check_rounded, size: 16),
                    label: const Text('价格通过'),
                  ),
                ],
                if (canDeliver) ...[
                  const SizedBox(width: 8),
                  FilledButton.icon(
                    onPressed: _busy ? null : _deliver,
                    style: FilledButton.styleFrom(
                      backgroundColor: AppColors.success,
                      minimumSize: const Size(0, 44),
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                    ),
                    icon: _busy
                        ? const SizedBox(
                            width: 15,
                            height: 15,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.local_shipping_outlined, size: 16),
                    label: const Text('确认出库'),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _pill(String text, Color color, Color background) {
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

  Widget _keyValue(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 88,
            child: Text(
              label,
              style: const TextStyle(fontSize: 11, color: AppColors.muted),
            ),
          ),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: const TextStyle(
                fontSize: 11.5,
                color: AppColors.ink2,
                height: 1.4,
              ),
            ),
          ),
        ],
      ),
    );
  }

  (String, Color, Color) get _deliveryMeta => switch (_sale.deliveryStatus) {
    'confirmed' => ('已出库', AppColors.success, AppColors.successSoft),
    _ => ('待出库', AppColors.warning, AppColors.warningSoft),
  };

  (String, Color, Color) get _priceAuditMeta =>
      switch (_sale.priceAuditStatus) {
        'approved' => ('价格已通过', AppColors.success, AppColors.successSoft),
        'rejected' => ('价格已驳回', AppColors.danger, AppColors.dangerSoft),
        _ => ('待审价', AppColors.warning, AppColors.warningSoft),
      };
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
      padding: const EdgeInsets.fromLTRB(11, 10, 11, 10),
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
            style: const TextStyle(fontSize: 10, color: AppColors.muted),
          ),
          const SizedBox(height: 4),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              value,
              style: TextStyle(
                fontSize: 15,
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

const _tableHeader = TextStyle(
  fontSize: 10.5,
  fontWeight: FontWeight.w600,
  color: AppColors.muted,
);
