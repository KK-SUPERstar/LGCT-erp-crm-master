import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'finance_payment_dialog.dart';
import 'format.dart';
import 'models.dart';
import 'theme.dart';

Future<MutationResult?> showFinanceDetailSheet(
  BuildContext context, {
  required AppController controller,
  ReceivableDoc? receivable,
  PayableDoc? payable,
}) {
  assert(receivable != null || payable != null);
  return showGeneralDialog<MutationResult>(
    context: context,
    barrierDismissible: true,
    barrierLabel: '关闭财务详情',
    barrierColor: const Color(0x730B1B33),
    transitionDuration: const Duration(milliseconds: 180),
    pageBuilder: (context, animation, secondaryAnimation) {
      return Align(
        alignment: Alignment.centerRight,
        child: FractionallySizedBox(
          heightFactor: 1,
          child: Material(
            color: Colors.transparent,
            child: _FinanceSheet(
              controller: controller,
              receivable: receivable,
              payable: payable,
            ),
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

class _FinanceSheet extends StatefulWidget {
  const _FinanceSheet({
    required this.controller,
    this.receivable,
    this.payable,
  });

  final AppController controller;
  final ReceivableDoc? receivable;
  final PayableDoc? payable;

  @override
  State<_FinanceSheet> createState() => _FinanceSheetState();
}

class _FinanceSheetState extends State<_FinanceSheet> {
  bool _busy = false;
  String _error = '';

  ReceivableDoc? get _ar => widget.receivable;
  PayableDoc? get _ap => widget.payable;
  bool get _isReceivable => _ar != null;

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

  Future<void> _confirmReceivable() async {
    final doc = _ar!;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('确认应收'),
        content: Text(
          '确认 ${doc.isInvoice ? '发票' : '销售单'} #${doc.displayNumber} '
          '的应收 ${formatMoney(doc.outstanding)}？\n\n确认后即可登记收款。',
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
    if (confirmed != true || !mounted || _busy) return;
    setState(() => _busy = true);
    final result = await widget.controller.confirmReceivable(
      doc,
      status: 'confirmed',
    );
    await _finish(result);
  }

  Future<void> _rejectReceivable() async {
    final doc = _ar!;
    final note = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('驳回应收'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '销售单 #${doc.displayNumber} 的应收将被标记为驳回，确认后才能重新处理。',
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
    final result = await widget.controller.confirmReceivable(
      doc,
      status: 'rejected',
      note: reason,
    );
    await _finish(result);
  }

  Future<void> _openReceipt() async {
    if (_busy) return;
    final result = await showReceiptDialog(
      context,
      controller: widget.controller,
      doc: _ar!,
    );
    if (!mounted || result == null) return;
    await _finish(result);
  }

  Future<void> _openPayment() async {
    if (_busy) return;
    final result = await showPaymentDialog(
      context,
      controller: widget.controller,
      doc: _ap!,
    );
    if (!mounted || result == null) return;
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
                  const SizedBox(height: 18),
                  _progress(),
                  const SizedBox(height: 22),
                  const _SectionLabel('单据信息'),
                  const SizedBox(height: 6),
                  ..._infoRows(),
                  if (_isReceivable) ...[
                    const SizedBox(height: 22),
                    const _SectionLabel('应收状态'),
                    const SizedBox(height: 6),
                    _kv('应收确认', _arStatusLabel),
                    _kv('回单状态', _receiptLabel),
                    _kv('核销状态', _settlementLabel),
                    _kv('已核销', formatMoney(_ar!.settledAmount)),
                    if (_ar!.settleable > 0.005)
                      _kv('可继续核销', formatMoney(_ar!.settleable)),
                  ] else ...[
                    const SizedBox(height: 22),
                    const _SectionLabel('应付状态'),
                    const SizedBox(height: 6),
                    _kv('付款状态', _payableLabel),
                    _kv(
                      '采购状态',
                      _ap!.status == 'received' ? '已入库' : _ap!.status,
                    ),
                  ],
                  const SizedBox(height: 20),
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
                      (_ar?.note ?? _ap?.note ?? '').isEmpty
                          ? '无备注'
                          : (_ar?.note ?? _ap?.note ?? ''),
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

  Widget _header() {
    return Container(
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
                  _isReceivable ? '应收详情' : '应付详情',
                  style: const TextStyle(
                    fontSize: 19,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                const SizedBox(height: 4),
                const Text(
                  'FINANCE / LEDGER DETAIL',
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
    final title = _isReceivable ? _ar!.partyName : _ap!.supplierName;
    final number = _isReceivable ? _ar!.displayNumber : _ap!.displayNumber;
    final (statusText, statusColor, statusSoft) = _isReceivable
        ? _ar!.isInvoice
              ? ('发票应收', AppColors.brand, AppColors.brandSoft)
              : switch (_ar!.receivableStatus) {
                  'confirmed' => (
                    '应收已确认',
                    AppColors.success,
                    AppColors.successSoft,
                  ),
                  'rejected' => (
                    '应收已驳回',
                    AppColors.danger,
                    AppColors.dangerSoft,
                  ),
                  _ => ('待确认应收', AppColors.warning, AppColors.warningSoft),
                }
        : _ap!.partiallyPaid
        ? ('部分付款', AppColors.warning, AppColors.warningSoft)
        : ('未付款', AppColors.danger, AppColors.dangerSoft);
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
            child: Icon(
              _isReceivable
                  ? Icons.request_quote_outlined
                  : Icons.receipt_long_outlined,
              size: 20,
              color: AppColors.brand,
            ),
          ),
          const SizedBox(width: 11),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '#$number',
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  title,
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
          _pill(statusText, statusColor, statusSoft),
        ],
      ),
    );
  }

  Widget _metrics() {
    final total = _isReceivable ? _ar!.totalAmount : _ap!.totalAmount;
    final paid = _isReceivable ? _ar!.paidAmount : _ap!.paidAmount;
    final open = _isReceivable ? _ar!.outstanding : _ap!.outstanding;
    return Row(
      children: [
        Expanded(
          child: _Metric(
            label: _isReceivable ? '单据金额' : '采购金额',
            value: formatMoney(total),
            color: AppColors.ink,
          ),
        ),
        const SizedBox(width: 9),
        Expanded(
          child: _Metric(
            label: _isReceivable ? '已收' : '已付',
            value: formatMoney(paid),
            color: AppColors.success,
          ),
        ),
        const SizedBox(width: 9),
        Expanded(
          child: _Metric(
            label: _isReceivable ? '未收' : '未付',
            value: formatMoney(open),
            color: _isReceivable ? AppColors.warning : AppColors.danger,
          ),
        ),
      ],
    );
  }

  Widget _progress() {
    final total = _isReceivable ? _ar!.totalAmount : _ap!.totalAmount;
    final paid = _isReceivable ? _ar!.paidAmount : _ap!.paidAmount;
    final ratio = total <= 0 ? 0.0 : (paid / total).clamp(0.0, 1.0);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const Text(
              '结算进度',
              style: TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
            const Spacer(),
            Text(
              '${(ratio * 100).toStringAsFixed(1)}%',
              style: TextStyle(
                fontSize: 10.5,
                color: ratio >= 1 ? AppColors.success : AppColors.muted,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
        const SizedBox(height: 6),
        ClipRRect(
          borderRadius: BorderRadius.circular(4),
          child: LinearProgressIndicator(
            value: ratio,
            minHeight: 7,
            color: ratio >= 1 ? AppColors.success : AppColors.brand,
            backgroundColor: AppColors.surfaceAlt,
          ),
        ),
      ],
    );
  }

  List<Widget> _infoRows() {
    if (_isReceivable) {
      final doc = _ar!;
      return [
        _kv('单据类型', doc.isInvoice ? '发票' : '销售单'),
        _kv('往来单位', doc.partyName),
        _kv('下单日期', formatDate(doc.date)),
        _kv('退货冲减', formatMoney(doc.returnDeducted)),
        _kv('单据状态', doc.isCancelled ? '已作废' : '有效'),
      ];
    }
    final doc = _ap!;
    return [
      _kv('单据类型', '采购单'),
      _kv('供应商', doc.supplierName),
      _kv('收货日期', formatDate(doc.date)),
      _kv('退货冲减', formatMoney(doc.returnedAmount)),
      _kv('单据状态', doc.status == 'received' ? '已入库' : doc.status),
    ];
  }

  Widget _footer() {
    final canConfirm = _isReceivable && _ar!.needsConfirm;
    final canReceipt = _isReceivable && _ar!.canReceipt;
    final canPay = !_isReceivable && _ap!.canPay;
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
                const Spacer(),
                OutlinedButton(
                  onPressed: _busy ? null : () => Navigator.of(context).pop(),
                  child: const Text('关闭'),
                ),
                if (canConfirm) ...[
                  const SizedBox(width: 8),
                  OutlinedButton(
                    onPressed: _busy ? null : _rejectReceivable,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppColors.danger,
                      side: const BorderSide(color: Color(0xFFEFC7C7)),
                    ),
                    child: const Text('驳回应收'),
                  ),
                  const SizedBox(width: 8),
                  FilledButton.icon(
                    onPressed: _busy ? null : _confirmReceivable,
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
                        : const Icon(Icons.verified_rounded, size: 16),
                    label: const Text('确认应收'),
                  ),
                ],
                if (canReceipt) ...[
                  const SizedBox(width: 8),
                  FilledButton.icon(
                    onPressed: _busy ? null : _openReceipt,
                    style: FilledButton.styleFrom(
                      backgroundColor: AppColors.success,
                      minimumSize: const Size(0, 44),
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                    ),
                    icon: const Icon(Icons.call_received_rounded, size: 16),
                    label: const Text('登记收款'),
                  ),
                ],
                if (canPay) ...[
                  const SizedBox(width: 8),
                  FilledButton.icon(
                    onPressed: _busy ? null : _openPayment,
                    style: FilledButton.styleFrom(
                      backgroundColor: AppColors.danger,
                      minimumSize: const Size(0, 44),
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                    ),
                    icon: const Icon(Icons.call_made_rounded, size: 16),
                    label: const Text('登记付款'),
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

  Widget _kv(String label, String value) {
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

  String get _arStatusLabel => switch (_ar!.receivableStatus) {
    'confirmed' => '已确认',
    'rejected' => '已驳回',
    _ => '待确认',
  };

  String get _receiptLabel => switch (_ar!.receiptStatus) {
    'confirmed' => '已回单',
    'rejected' => '已驳回',
    _ => '待回单',
  };

  String get _settlementLabel => switch (_ar!.settlementStatus) {
    'settled' => '已核销',
    'partial' => '部分核销',
    _ => '未核销',
  };

  String get _payableLabel => switch (_ap!.payableStatus) {
    'settled' => '已付清',
    'partial' => '部分付款',
    _ => '未付款',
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
