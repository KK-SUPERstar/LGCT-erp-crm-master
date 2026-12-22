import 'package:flutter/material.dart';

import '../core/api_client.dart';
import '../widgets/common.dart';

/// 财务管理：利润表 + 资产负债 + 现金流水（finance/analytics 聚合接口）
class FinancePage extends StatefulWidget {
  const FinancePage({super.key});

  @override
  State<FinancePage> createState() => _FinancePageState();
}

class _FinancePageState extends State<FinancePage> {
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _profit;
  Map<String, dynamic>? _balance;
  List<dynamic> _cashFlow = [];
  List<dynamic> _receivablePayable = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.get('finance/analytics');
      final result = data['result'];
      if (result is Map) {
        _profit = (result['profit'] is Map) ? Map<String, dynamic>.from(result['profit'] as Map) : null;
        _balance = (result['balance'] is Map) ? Map<String, dynamic>.from(result['balance'] as Map) : null;
        _cashFlow = result['cashFlow'] is List ? result['cashFlow'] as List : const [];
        _receivablePayable = result['receivablePayable'] is List ? result['receivablePayable'] as List : const [];
      }
    } on ApiException catch (e) {
      _error = e.message;
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  static String _money(dynamic v) {
    final n = v is num ? v : num.tryParse(v?.toString() ?? '');
    if (n == null) return '0.00';
    return n.toStringAsFixed(2);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('财务管理')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? loadingView()
            : _error != null
                ? errorView(_error!, _load)
                : ListView(
                    padding: const EdgeInsets.all(16),
                    children: [
                      _section('利润表', [
                        _kv('销售收入', _money(_profit?['salesRevenue'])),
                        _kv('销售成本', _money(_profit?['salesCost'])),
                        _kv('毛利', _money(_profit?['grossProfit']), color: const Color(0xFF1668DC)),
                        _kv('其他收入', _money(_profit?['otherIncome'])),
                        _kv('费用支出', _money(_profit?['expenses'])),
                        _kv('净利润', _money(_profit?['netProfit']), bold: true),
                      ]),
                      const SizedBox(height: 12),
                      _section('资产负债', [
                        _kv('现金', _money(_balance?['assets'] is Map ? (_balance!['assets'] as Map)['cash'] : null)),
                        _kv('库存价值', _money(_balance?['assets'] is Map ? (_balance!['assets'] as Map)['inventory'] : null)),
                        _kv('应收账款', _money(_balance?['assets'] is Map ? (_balance!['assets'] as Map)['receivable'] : null)),
                        _kv('应付账款', _money(_balance?['liabilities'] is Map ? (_balance!['liabilities'] as Map)['payable'] : null)),
                        _kv('净资产', _money(_balance?['equity']), bold: true),
                      ]),
                      const SizedBox(height: 12),
                      if (_receivablePayable.isNotEmpty)
                        _section('往来应收应付', [
                          for (final r in _receivablePayable.take(8))
                            _kv(
                              '${r['clientName']}',
                              '收 ${_money(r['receivable'])} / 付 ${_money(r['payable'])}',
                            ),
                        ]),
                      const SizedBox(height: 12),
                      if (_cashFlow.isNotEmpty)
                        _section('近期现金流水（近 ${_cashFlow.length} 天）', [
                          for (final f in _cashFlow.reversed.take(15))
                            _kv('${f['date']}', '入 ${_money(f['inflow'])} / 出 ${_money(f['outflow'])}'),
                        ]),
                      const SizedBox(height: 24),
                    ],
                  ),
      ),
    );
  }

  Widget _section(String title, List<Widget> rows) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
            const Divider(),
            ...rows,
          ],
        ),
      ),
    );
  }

  Widget _kv(String k, String v, {bool bold = false, Color? color}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(k, style: TextStyle(color: Colors.grey.shade700, fontSize: 13)),
          Text(v,
              style: TextStyle(
                fontSize: 13.5,
                fontWeight: bold ? FontWeight.bold : FontWeight.w500,
                color: color,
              )),
        ],
      ),
    );
  }
}
