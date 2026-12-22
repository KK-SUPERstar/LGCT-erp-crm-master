import 'package:flutter/material.dart';

import '../core/api_client.dart';
import '../models/models.dart';
import '../widgets/common.dart';

/// 采购单详情：供货商 + 采购明细（数量 × 进价）+ 合计
///
/// 与销售单详情一致的交互：进入按 id 拉最新数据，支持下拉刷新。
class PurchaseDetailPage extends StatefulWidget {
  final String purchaseId;
  final Purchase? initial;
  const PurchaseDetailPage({super.key, required this.purchaseId, this.initial});

  @override
  State<PurchaseDetailPage> createState() => _PurchaseDetailPageState();
}

class _PurchaseDetailPageState extends State<PurchaseDetailPage> {
  Purchase? _purchase;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _purchase = widget.initial;
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.get('purchase/read/${widget.purchaseId}');
      final result = data['result'];
      if (!mounted) return;
      setState(() {
        _purchase = result is Map<String, dynamic> ? Purchase.fromJson(result) : _purchase;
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

  @override
  Widget build(BuildContext context) {
    final p = _purchase;
    return Scaffold(
      appBar: AppBar(title: Text(p == null ? '采购单详情' : '采购单 #${p.number}')),
      body: p == null
          ? (_loading ? loadingView() : errorView(_error ?? '加载失败', _load))
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(12, 12, 12, 24),
                children: [
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              const Icon(Icons.factory_outlined, size: 20, color: Color(0xFF1668DC)),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(p.supplierName.isEmpty ? '未知供货商' : p.supplierName,
                                    style: const TextStyle(fontSize: 17, fontWeight: FontWeight.bold)),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          _kv('单号', '#${p.number}'),
                          _kv('日期', fmtDateTime(p.date)),
                          _kv('明细', '${p.items.length} 项'),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(14, 12, 14, 8),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('采购明细', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
                          const SizedBox(height: 6),
                          if (p.items.isEmpty)
                            Padding(
                              padding: const EdgeInsets.symmetric(vertical: 16),
                              child: Text('无明细', style: TextStyle(color: Colors.grey.shade600)),
                            )
                          else
                            ...p.items.asMap().entries.map((e) {
                              final i = e.key;
                              final it = e.value;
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
                                                  '${money(it.quantity)}${it.unit.isEmpty ? '' : ' ${it.unit}'} × ¥${money(it.costPrice)}',
                                                ].join(' · '),
                                                style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                                              ),
                                            ],
                                          ),
                                        ),
                                        const SizedBox(width: 8),
                                        Text('¥${money(it.amount)}', style: const TextStyle(fontWeight: FontWeight.w600)),
                                      ],
                                    ),
                                  ),
                                ],
                              );
                            }),
                          if (p.items.isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 10, top: 2),
                              child: Row(
                                mainAxisAlignment: MainAxisAlignment.end,
                                children: [
                                  const Text('合计 ', style: TextStyle(fontSize: 13)),
                                  Text('¥${money(p.totalAmount)}',
                                      style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16, color: Color(0xFF1668DC))),
                                ],
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                  if (p.note.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    Card(
                      child: ListTile(
                        dense: true,
                        leading: const Icon(Icons.sticky_note_2_outlined),
                        title: const Text('备注'),
                        subtitle: Text(p.note),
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
}
