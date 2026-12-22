import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'format.dart';
import 'models.dart';
import 'theme.dart';

Future<MutationResult?> showPurchaseDetailSheet(
  BuildContext context, {
  required Purchase purchase,
  required AppController controller,
}) {
  return showGeneralDialog<MutationResult>(
    context: context,
    barrierDismissible: true,
    barrierLabel: '关闭采购单',
    barrierColor: const Color(0x730B1B33),
    transitionDuration: const Duration(milliseconds: 180),
    pageBuilder: (context, animation, secondaryAnimation) {
      return Align(
        alignment: Alignment.centerRight,
        child: FractionallySizedBox(
          heightFactor: 1,
          child: Material(
            color: Colors.transparent,
            child: _PurchaseSheet(purchase: purchase, controller: controller),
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

class _PurchaseSheet extends StatefulWidget {
  const _PurchaseSheet({required this.purchase, required this.controller});

  final Purchase purchase;
  final AppController controller;

  @override
  State<_PurchaseSheet> createState() => _PurchaseSheetState();
}

class _PurchaseSheetState extends State<_PurchaseSheet> {
  bool _busy = false;
  String _error = '';

  Purchase get _purchase => widget.purchase;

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

  Future<void> _approve() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('审核通过'),
        content: Text(
          '确认审核通过采购单 #${_purchase.displayNumber}？\n\n'
          '审核通过后仍需确认收货，才会写入库存和生成应付。',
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
    final result = await widget.controller.auditPurchase(
      _purchase,
      status: 'approved',
    );
    await _finish(result);
  }

  Future<void> _reject() async {
    final note = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('驳回采购单'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '采购单 #${_purchase.displayNumber} 将被驳回并作废。',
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
    final result = await widget.controller.auditPurchase(
      _purchase,
      status: 'rejected',
      note: reason,
    );
    await _finish(result);
  }

  Future<void> _receive() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('确认收货'),
        content: Text(
          '确认采购单 #${_purchase.displayNumber} 已到货？\n\n'
          '确认后将按 ${_purchase.items.length} 条明细写入库存，'
          '更新移动加权成本，并生成应付。',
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
    if (confirmed != true || !mounted || _busy) return;
    setState(() => _busy = true);
    final result = await widget.controller.receivePurchase(_purchase);
    await _finish(result);
  }

  Future<void> _delete() async {
    final received = _purchase.isReceived;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除采购单'),
        content: Text(
          received
              ? '该采购单已收货，删除会从库存中扣回本单入库数量并回滚成本。\n\n'
                    '如果库存已被销售或出库消耗，删除可能失败。确定继续？'
              : '删除后该采购单将被作废，未收货单据不会影响库存。',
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
    final result = await widget.controller.deletePurchase(_purchase);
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
                  const _SectionLabel('采购明细'),
                  const SizedBox(height: 8),
                  _items(),
                  const SizedBox(height: 22),
                  const _SectionLabel('单据信息'),
                  const SizedBox(height: 6),
                  _keyValue(
                    '供应商',
                    _purchase.supplierName.isEmpty
                        ? '—'
                        : _purchase.supplierName,
                  ),
                  _keyValue('下单日期', formatDate(_purchase.date)),
                  _keyValue('审核状态', _auditLabel),
                  if (_purchase.reviewNote.isNotEmpty)
                    _keyValue('审核备注', _purchase.reviewNote),
                  if (_purchase.receivedAt != null)
                    _keyValue('收货时间', formatDate(_purchase.receivedAt!)),
                  if (_purchase.receiveNote.isNotEmpty)
                    _keyValue('收货备注', _purchase.receiveNote),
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
                      _purchase.note.isEmpty ? '无备注' : _purchase.note,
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

  String get _auditLabel => switch (_purchase.auditStatus) {
    'approved' => '已审核',
    'rejected' => '已驳回',
    _ => '待审核',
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
                  '采购单详情',
                  style: TextStyle(
                    fontSize: 19,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                SizedBox(height: 4),
                Text(
                  'PURCHASE / ORDER DETAIL',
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
    final status = _statusMeta(_purchase);
    final audit = _auditMeta(_purchase);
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
              Icons.local_shipping_outlined,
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
                  '#${_purchase.displayNumber}',
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  _purchase.supplierName.isEmpty
                      ? '未指定供应商'
                      : _purchase.supplierName,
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
          _pill(status.$1, status.$2, status.$3),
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
            label: '采购金额',
            value: formatMoney(_purchase.totalAmount),
            color: AppColors.ink,
          ),
        ),
        const SizedBox(width: 9),
        Expanded(
          child: _Metric(
            label: '已付金额',
            value: formatMoney(_purchase.paidAmount),
            color: AppColors.success,
          ),
        ),
        const SizedBox(width: 9),
        Expanded(
          child: _Metric(
            label: '未付金额',
            value: formatMoney(_purchase.openAmount),
            color: _purchase.openAmount > 0.005
                ? AppColors.warning
                : AppColors.muted,
          ),
        ),
      ],
    );
  }

  Widget _items() {
    final items = _purchase.items;
    if (items.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppColors.surfaceAlt,
          borderRadius: BorderRadius.circular(8),
        ),
        child: const Text(
          '无采购明细',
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
                    '进价',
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
                        if (item.barcode.isNotEmpty)
                          Text(
                            item.barcode,
                            style: AppText.mono.copyWith(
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
                      formatMoney(item.costPrice),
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
                  formatMoney(_purchase.totalAmount),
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
    final canAudit = _purchase.needsAudit;
    final canReceive = _purchase.needsReceive;
    final canDelete = !_purchase.isCancelled;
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
                    onPressed: _busy ? null : _reject,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppColors.danger,
                      side: const BorderSide(color: Color(0xFFEFC7C7)),
                    ),
                    child: const Text('驳回'),
                  ),
                  const SizedBox(width: 8),
                  FilledButton.icon(
                    onPressed: _busy ? null : _approve,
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
                        : const Icon(Icons.verified_outlined, size: 16),
                    label: const Text('审核通过'),
                  ),
                ],
                if (canReceive) ...[
                  const SizedBox(width: 8),
                  FilledButton.icon(
                    onPressed: _busy ? null : _receive,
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
                        : const Icon(Icons.south_west_rounded, size: 16),
                    label: const Text('确认收货'),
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

String _statusLabel(Purchase purchase) => switch (purchase.status) {
  'received' => '已收货',
  'cancelled' => '已作废',
  _ => '待收货',
};

(Color, Color) _statusColors(Purchase purchase) => switch (purchase.status) {
  'received' => (AppColors.success, AppColors.successSoft),
  'cancelled' => (AppColors.muted, AppColors.surfaceAlt),
  _ => (AppColors.warning, AppColors.warningSoft),
};

(String, Color, Color) _statusMeta(Purchase purchase) {
  final colors = _statusColors(purchase);
  return (_statusLabel(purchase), colors.$1, colors.$2);
}

(String, Color, Color) _auditMeta(Purchase purchase) =>
    switch (purchase.auditStatus) {
      'approved' => ('已审核', AppColors.success, AppColors.successSoft),
      'rejected' => ('已驳回', AppColors.danger, AppColors.dangerSoft),
      _ => ('待审核', AppColors.warning, AppColors.warningSoft),
    };
