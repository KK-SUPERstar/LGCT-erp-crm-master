import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/api_client.dart';
import '../core/app_state.dart';
import '../models/models.dart';
import '../widgets/common.dart';

/// 收款状态标签文案与配色（与网页端一致）
({String text, Color color}) paymentTag(String status) => switch (status) {
      'paid' => (text: '已收款', color: Colors.green),
      'partially' => (text: '部分收款', color: Colors.orange),
      _ => (text: '未收款', color: Colors.grey),
    };

/// 销售单详情：明细 + 金额 + 收款
///
/// - 进入时按 id 重新拉 `sale/read/:id`，保证收款后金额是最新的
/// - `initial` 仅用于首屏秒显（来自列表行），拉取成功后覆盖
class SaleDetailPage extends StatefulWidget {
  final String saleId;
  final Sale? initial;
  const SaleDetailPage({super.key, required this.saleId, this.initial});

  @override
  State<SaleDetailPage> createState() => _SaleDetailPageState();
}

class _SaleDetailPageState extends State<SaleDetailPage> {
  Sale? _sale;
  bool _loading = true;
  String? _error;
  bool _paying = false;

  @override
  void initState() {
    super.initState();
    _sale = widget.initial;
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.get('sale/read/${widget.saleId}');
      final result = data['result'];
      if (!mounted) return;
      setState(() {
        _sale = result is Map<String, dynamic> ? Sale.fromJson(result) : _sale;
        _loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  /// 收款：金额默认待收全额，可改小（部分收款）
  Future<void> _collect() async {
    final sale = _sale;
    if (sale == null || _paying) return;

    final canFinance = context.read<AppState>().user?.can('finance') ?? false;
    if (!canFinance) {
      toast(context, '没有收款权限，请让财务人员操作', isError: true);
      return;
    }

    final ctrl = TextEditingController(text: money(sale.outstanding));
    final formKey = GlobalKey<FormState>();
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text('销售单 #${sale.number} 收款'),
        content: Form(
          key: formKey,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('本单金额 ¥${money(sale.totalAmount)}　已收 ¥${money(sale.paidAmount)}',
                  style: TextStyle(fontSize: 13, color: Colors.grey.shade700)),
              const SizedBox(height: 4),
              Text('待收 ¥${money(sale.outstanding)}',
                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Colors.orange)),
              const SizedBox(height: 12),
              TextFormField(
                controller: ctrl,
                autofocus: true,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(labelText: '本次收款金额 *', border: OutlineInputBorder()),
                validator: (v) {
                  final n = num.tryParse(v?.trim() ?? '');
                  if (n == null) return '请填写收款金额';
                  if (n <= 0) return '收款金额必须大于 0';
                  if (n > sale.outstanding + 0.005) return '不能超过待收 ¥${money(sale.outstanding)}';
                  return null;
                },
              ),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('取消')),
          FilledButton(
            onPressed: () {
              if (formKey.currentState!.validate()) Navigator.pop(c, true);
            },
            child: const Text('确认收款'),
          ),
        ],
      ),
    );
    final amount = num.tryParse(ctrl.text.trim()) ?? 0;
    ctrl.dispose();
    if (ok != true || !mounted) return;

    setState(() => _paying = true);
    try {
      await ApiClient.post('payment/create', {
        'sale': sale.id,
        'client': sale.clientId,
        'amount': amount,
        'date': DateTime.now().toUtc().toIso8601String(),
        'description': '销售单收款 #${sale.number}',
      });
      if (!mounted) return;
      toast(context, '收款成功 ¥${money(amount)}');
      await _load();
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.message, isError: true);
    } finally {
      if (mounted) setState(() => _paying = false);
    }
  }

  /// 作废销售单：后端会把库存按流水精确回滚，单据置为已作废
  Future<void> _cancel() async {
    final sale = _sale;
    if (sale == null) return;

    final canSale = context.read<AppState>().user?.can('sale') ?? false;
    if (!canSale) {
      toast(context, '没有销售单权限，无法作废', isError: true);
      return;
    }

    if (sale.paidAmount > 0.005) {
      toast(context, '该单已收款 ¥${money(sale.paidAmount)}，请先冲销收款再作废', isError: true);
      return;
    }

    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('作废销售单'),
        content: Text(
          '确认作废 #${sale.number}（¥${money(sale.totalAmount)}）？\n'
          '作废后单据保留但状态变为「已作废」，出库的商品库存会自动加回。',
          style: const TextStyle(height: 1.5),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('取消')),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            child: const Text('确认作废'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;

    setState(() => _paying = true);
    try {
      await ApiClient.delete('sale/delete/${sale.id}');
      if (!mounted) return;
      toast(context, '已作废，库存已回滚');
      Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.message, isError: true);
      setState(() => _paying = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final sale = _sale;
    return Scaffold(
      appBar: AppBar(
        title: Text(sale == null ? '销售单详情' : '销售单 #${sale.number}'),
        actions: [
          if (sale != null && !sale.cancelled)
            PopupMenuButton<String>(
              enabled: !_paying,
              onSelected: (v) {
                if (v == 'cancel') _cancel();
              },
              itemBuilder: (_) => const [
                PopupMenuItem(
                  value: 'cancel',
                  child: ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    leading: Icon(Icons.cancel_outlined, color: Colors.red, size: 20),
                    title: Text('作废单据'),
                  ),
                ),
              ],
            ),
        ],
      ),
      body: sale == null
          ? (_loading ? loadingView() : errorView(_error ?? '加载失败', _load))
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(12, 12, 12, 96),
                children: [
                  _headerCard(sale),
                  const SizedBox(height: 10),
                  _amountCard(sale),
                  const SizedBox(height: 10),
                  _itemsCard(sale),
                  if (sale.note.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    Card(
                      child: ListTile(
                        dense: true,
                        leading: const Icon(Icons.sticky_note_2_outlined),
                        title: const Text('备注'),
                        subtitle: Text(sale.note),
                      ),
                    ),
                  ],
                  if (_error != null) ...[
                    const SizedBox(height: 10),
                    Text('刷新失败：$_error', style: const TextStyle(color: Colors.red, fontSize: 12)),
                  ],
                ],
              ),
            ),
      bottomNavigationBar: sale == null || sale.cancelled || sale.outstanding <= 0.005
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
                child: FilledButton.icon(
                  onPressed: _paying ? null : _collect,
                  style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                  icon: _paying
                      ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                      : const Icon(Icons.payments_outlined),
                  label: Text('收款 ¥${money(sale.outstanding)}', style: const TextStyle(fontSize: 16)),
                ),
              ),
            ),
    );
  }

  Widget _headerCard(Sale s) {
    final pay = paymentTag(s.paymentStatus);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(s.clientName.isEmpty ? '未知客户' : s.clientName,
                      style: const TextStyle(fontSize: 17, fontWeight: FontWeight.bold)),
                ),
                if (s.cancelled)
                  const Chip(
                    label: Text('已作废', style: TextStyle(fontSize: 11, color: Colors.white)),
                    backgroundColor: Colors.red,
                    visualDensity: VisualDensity.compact,
                    padding: EdgeInsets.zero,
                  )
                else
                  Chip(
                    label: Text(pay.text, style: const TextStyle(fontSize: 11, color: Colors.white)),
                    backgroundColor: pay.color,
                    visualDensity: VisualDensity.compact,
                    padding: EdgeInsets.zero,
                  ),
              ],
            ),
            const SizedBox(height: 6),
            _kv('单号', '#${s.number}'),
            _kv('日期', fmtDateTime(s.date)),
            _kv('明细', '${s.items.length} 项'),
          ],
        ),
      ),
    );
  }

  Widget _amountCard(Sale s) {
    return Card(
      color: Colors.blueGrey.shade50,
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          children: [
            _moneyRow('单据金额', '¥${money(s.totalAmount)}'),
            _moneyRow('已收金额', '¥${money(s.paidAmount)}', color: Colors.green),
            const Divider(height: 18),
            _moneyRow('待收金额', '¥${money(s.outstanding)}',
                color: s.outstanding > 0.005 ? Colors.orange.shade800 : Colors.green, bold: true),
            if (s.totalCost > 0) ...[
              const SizedBox(height: 6),
              _moneyRow('成本合计', '¥${money(s.totalCost)}', small: true),
              _moneyRow('毛利', '¥${money(s.grossProfit)}', small: true, color: Colors.blue),
            ],
          ],
        ),
      ),
    );
  }

  Widget _itemsCard(Sale s) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 6),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('销售明细', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
            const SizedBox(height: 6),
            if (s.items.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 16),
                child: Text('无明细', style: TextStyle(color: Colors.grey.shade600)),
              )
            else
              ...s.items.asMap().entries.map((e) {
                final i = e.key;
                final it = e.value;
                final amt = it.serverAmount != 0 ? it.serverAmount : it.amount;
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Divider(height: 1),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text('${i + 1}. ${it.name}',
                                    style: const TextStyle(fontWeight: FontWeight.w600)),
                                const SizedBox(height: 2),
                                Text(
                                  [
                                    if (it.barcode.isNotEmpty) '条码 ${it.barcode}',
                                    '${money(it.quantity)} × ¥${money(it.price)}',
                                  ].join(' · '),
                                  style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 8),
                          Text('¥${money(amt)}', style: const TextStyle(fontWeight: FontWeight.w600)),
                        ],
                      ),
                    ),
                  ],
                );
              }),
            if (s.items.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: 10, top: 2),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    const Text('合计 ', style: TextStyle(fontSize: 13)),
                    Text('¥${money(s.totalAmount)}',
                        style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _kv(String k, String v) => Padding(
        padding: const EdgeInsets.only(top: 3),
        child: Row(
          children: [
            SizedBox(width: 48, child: Text(k, style: TextStyle(fontSize: 13, color: Colors.grey.shade600))),
            Expanded(child: Text(v, style: const TextStyle(fontSize: 13))),
          ],
        ),
      );

  Widget _moneyRow(String label, String value, {Color? color, bool bold = false, bool small = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Row(
          children: [
            Text(label,
                style: TextStyle(
                    fontSize: small ? 12 : 13,
                    color: small ? Colors.grey.shade700 : Colors.black87)),
            const Spacer(),
            Text(value,
                style: TextStyle(
                  fontSize: bold ? 17 : (small ? 13 : 14),
                  fontWeight: bold ? FontWeight.bold : FontWeight.w500,
                  color: color,
                )),
          ],
        ),
      );
}
