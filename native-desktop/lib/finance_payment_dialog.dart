import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'format.dart';
import 'models.dart';
import 'theme.dart';

Future<MutationResult?> showReceiptDialog(
  BuildContext context, {
  required AppController controller,
  required ReceivableDoc doc,
}) {
  return showDialog<MutationResult>(
    context: context,
    barrierDismissible: false,
    barrierColor: const Color(0x800B1B33),
    builder: (context) => _ReceiptDialog(controller: controller, doc: doc),
  );
}

Future<MutationResult?> showPaymentDialog(
  BuildContext context, {
  required AppController controller,
  required PayableDoc doc,
}) {
  return showDialog<MutationResult>(
    context: context,
    barrierDismissible: false,
    barrierColor: const Color(0x800B1B33),
    builder: (context) => _PaymentDialog(controller: controller, doc: doc),
  );
}

class _ReceiptDialog extends StatefulWidget {
  const _ReceiptDialog({required this.controller, required this.doc});

  final AppController controller;
  final ReceivableDoc doc;

  @override
  State<_ReceiptDialog> createState() => _ReceiptDialogState();
}

class _ReceiptDialogState extends State<_ReceiptDialog> {
  final TextEditingController _amount = TextEditingController();
  final TextEditingController _ref = TextEditingController();
  final TextEditingController _note = TextEditingController();
  String _error = '';
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _amount.text = widget.doc.outstanding.toStringAsFixed(2);
  }

  @override
  void dispose() {
    _amount.dispose();
    _ref.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_saving) return;
    final amount = double.tryParse(_amount.text.trim()) ?? 0;
    final outstanding = widget.doc.outstanding;
    if (amount <= 0) {
      setState(() => _error = '收款金额必须大于 0');
      return;
    }
    if (amount > outstanding + 0.005) {
      setState(() => _error = '最多可收款 ${formatMoney(outstanding)}');
      return;
    }
    setState(() {
      _saving = true;
      _error = '';
    });
    final result = await widget.controller.createReceipt(
      doc: widget.doc,
      amount: amount,
      ref: _ref.text,
      note: _note.text,
    );
    if (!mounted) return;
    if (!result.ok) {
      setState(() {
        _saving = false;
        _error = result.message;
      });
      return;
    }
    Navigator.of(context).pop(result);
  }

  @override
  Widget build(BuildContext context) {
    return _PaymentDialogShell(
      icon: Icons.call_received_rounded,
      title: '登记收款',
      subtitle:
          '${widget.doc.isInvoice ? '发票' : '销售单'} #${widget.doc.displayNumber} · ${widget.doc.partyName}',
      accent: AppColors.success,
      soft: AppColors.successSoft,
      child: _form(
        amountLabel: '收款金额',
        maxHint: '本单未收 ${formatMoney(widget.doc.outstanding)}',
        extra: _refField('收款凭证号 / 银行流水号'),
        error: _error,
        saving: _saving,
        submitLabel: '确认收款',
        onSubmit: _submit,
      ),
    );
  }

  Widget _refField(String hint) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          '凭证 / 流水号',
          style: TextStyle(fontSize: 10.5, color: AppColors.muted),
        ),
        const SizedBox(height: 5),
        SizedBox(
          height: 38,
          child: TextField(
            controller: _ref,
            style: const TextStyle(fontSize: 12),
            decoration: InputDecoration(hintText: hint),
          ),
        ),
      ],
    );
  }

  Widget _form({
    required String amountLabel,
    required String maxHint,
    required Widget extra,
    required String error,
    required bool saving,
    required String submitLabel,
    required Future<void> Function() onSubmit,
  }) => _amountForm(
    amount: _amount,
    amountLabel: amountLabel,
    maxHint: maxHint,
    extra: extra,
    note: _note,
    error: error,
    saving: saving,
    submitLabel: submitLabel,
    onSubmit: onSubmit,
  );
}

class _PaymentDialog extends StatefulWidget {
  const _PaymentDialog({required this.controller, required this.doc});

  final AppController controller;
  final PayableDoc doc;

  @override
  State<_PaymentDialog> createState() => _PaymentDialogState();
}

class _PaymentDialogState extends State<_PaymentDialog> {
  final TextEditingController _amount = TextEditingController();
  final TextEditingController _method = TextEditingController();
  final TextEditingController _ref = TextEditingController();
  final TextEditingController _note = TextEditingController();
  String _error = '';
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _amount.text = widget.doc.outstanding.toStringAsFixed(2);
    _method.text = '银行转账';
  }

  @override
  void dispose() {
    _amount.dispose();
    _method.dispose();
    _ref.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_saving) return;
    final amount = double.tryParse(_amount.text.trim()) ?? 0;
    final outstanding = widget.doc.outstanding;
    if (amount <= 0) {
      setState(() => _error = '付款金额必须大于 0');
      return;
    }
    if (amount > outstanding + 0.005) {
      setState(() => _error = '最多可付款 ${formatMoney(outstanding)}');
      return;
    }
    setState(() {
      _saving = true;
      _error = '';
    });
    final result = await widget.controller.createPayment(
      doc: widget.doc,
      amount: amount,
      method: _method.text,
      ref: _ref.text,
      note: _note.text,
    );
    if (!mounted) return;
    if (!result.ok) {
      setState(() {
        _saving = false;
        _error = result.message;
      });
      return;
    }
    Navigator.of(context).pop(result);
  }

  @override
  Widget build(BuildContext context) {
    return _PaymentDialogShell(
      icon: Icons.call_made_rounded,
      title: '登记付款',
      subtitle: '采购单 #${widget.doc.displayNumber} · ${widget.doc.supplierName}',
      accent: AppColors.danger,
      soft: AppColors.dangerSoft,
      child: _amountForm(
        amount: _amount,
        amountLabel: '付款金额',
        maxHint: '本单未付 ${formatMoney(widget.doc.outstanding)}',
        extra: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              '付款方式',
              style: TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
            const SizedBox(height: 5),
            SizedBox(
              height: 38,
              child: TextField(
                controller: _method,
                style: const TextStyle(fontSize: 12),
                decoration: const InputDecoration(hintText: '如银行转账、现金'),
              ),
            ),
            const SizedBox(height: 12),
            const Text(
              '凭证 / 流水号',
              style: TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
            const SizedBox(height: 5),
            SizedBox(
              height: 38,
              child: TextField(
                controller: _ref,
                style: const TextStyle(fontSize: 12),
                decoration: const InputDecoration(hintText: '付款凭证号 / 银行流水号'),
              ),
            ),
          ],
        ),
        note: _note,
        error: _error,
        saving: _saving,
        submitLabel: '确认付款',
        onSubmit: _submit,
      ),
    );
  }
}

Widget _amountForm({
  required TextEditingController amount,
  required String amountLabel,
  required String maxHint,
  required Widget extra,
  required TextEditingController note,
  required String error,
  required bool saving,
  required String submitLabel,
  required Future<void> Function() onSubmit,
}) {
  return Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    mainAxisSize: MainAxisSize.min,
    children: [
      Text(
        amountLabel,
        style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
      ),
      const SizedBox(height: 5),
      SizedBox(
        height: 42,
        child: TextField(
          controller: amount,
          autofocus: true,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          style: AppText.number.copyWith(
            fontSize: 16,
            fontWeight: FontWeight.w700,
          ),
          decoration: const InputDecoration(
            prefixText: '¥ ',
            prefixStyle: TextStyle(fontSize: 14, color: AppColors.faint),
          ),
        ),
      ),
      const SizedBox(height: 5),
      Text(
        maxHint,
        style: const TextStyle(fontSize: 10, color: AppColors.faint),
      ),
      const SizedBox(height: 16),
      extra,
      const SizedBox(height: 14),
      const Text(
        '备注',
        style: TextStyle(fontSize: 10.5, color: AppColors.muted),
      ),
      const SizedBox(height: 5),
      SizedBox(
        height: 58,
        child: TextField(
          controller: note,
          maxLines: 2,
          style: const TextStyle(fontSize: 11.5),
          decoration: const InputDecoration(hintText: '可选，记录对账说明'),
        ),
      ),
      if (error.isNotEmpty) ...[
        const SizedBox(height: 10),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 8),
          decoration: BoxDecoration(
            color: AppColors.dangerSoft,
            borderRadius: BorderRadius.circular(6),
          ),
          child: Text(
            error,
            style: const TextStyle(
              fontSize: 10.5,
              color: AppColors.danger,
              height: 1.4,
            ),
          ),
        ),
      ],
      const SizedBox(height: 16),
      FilledButton.icon(
        onPressed: saving ? null : onSubmit,
        style: FilledButton.styleFrom(
          minimumSize: const Size(0, 42),
          padding: const EdgeInsets.symmetric(horizontal: 14),
        ),
        icon: saving
            ? const SizedBox(
                width: 15,
                height: 15,
                child: CircularProgressIndicator(
                  strokeWidth: 2,
                  color: Colors.white,
                ),
              )
            : const Icon(Icons.check_rounded, size: 17),
        label: Text(saving ? '提交中…' : submitLabel),
      ),
    ],
  );
}

class _PaymentDialogShell extends StatelessWidget {
  const _PaymentDialogShell({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.accent,
    required this.soft,
    required this.child,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final Color accent;
  final Color soft;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: AppColors.surface,
      insetPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: SizedBox(
        width: 460,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 18, 20, 18),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Container(
                    width: 38,
                    height: 38,
                    decoration: BoxDecoration(
                      color: soft,
                      borderRadius: BorderRadius.circular(9),
                    ),
                    child: Icon(icon, size: 19, color: accent),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          style: const TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w700,
                            color: AppColors.ink,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          subtitle,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 10.5,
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
                      size: 19,
                      color: AppColors.muted,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              child,
            ],
          ),
        ),
      ),
    );
  }
}
