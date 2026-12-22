import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'theme.dart';

/* -------------------------------------------------------------------------- */
/*                                 财务报表                                   */
/* -------------------------------------------------------------------------- */

class FinanceReportsView extends StatefulWidget {
  const FinanceReportsView({super.key, required this.controller});

  final AppController controller;

  @override
  State<FinanceReportsView> createState() => _FinanceReportsViewState();
}

class _FinanceReportsViewState extends State<FinanceReportsView> {
  Map<String, dynamic> _data = const {};
  bool _loading = true;
  String _error = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final json = await widget.controller.api.getJson('finance/analytics');
      if (!mounted) return;
      setState(() {
        _data = financeMap(json['result']);
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  Map<String, dynamic> get _balance => financeMap(_data['balance']);
  Map<String, dynamic> get _assets => financeMap(_balance['assets']);
  Map<String, dynamic> get _liabilities => financeMap(_balance['liabilities']);
  Map<String, dynamic> get _profit => financeMap(_data['profit']);

  double get _receivableTotal {
    return financeRows(_data['receivablePayable']).fold(
      0,
      (sum, row) => sum + mathMax0(financeNum(row['receivable'])),
    );
  }

  double get _payableTotal {
    return financeRows(_data['receivablePayable']).fold(
      0,
      (sum, row) => sum + mathMax0(financeNum(row['payable'])),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '应收总额',
              value: formatMoney(_receivableTotal),
              hint: '按客户归集的未收余额',
              tone: FinanceTone.brand,
              icon: Icons.request_quote_outlined,
            ),
            FinanceMetricSpec(
              label: '应付总额',
              value: formatMoney(_payableTotal),
              hint: '按供应商归集的未付余额',
              tone: FinanceTone.bad,
              icon: Icons.receipt_long_outlined,
            ),
            FinanceMetricSpec(
              label: '现金余额',
              value: formatMoney(financeNum(_assets['cash'])),
              hint: '收款减付款及费用',
              tone: FinanceTone.neutral,
              icon: Icons.account_balance_wallet_outlined,
            ),
            FinanceMetricSpec(
              label: '净利润',
              value: formatMoney(financeNum(_profit['netProfit'])),
              hint: '销售毛利 + 其他收入 - 费用',
              tone: financeNum(_profit['netProfit']) >= 0
                  ? FinanceTone.ok
                  : FinanceTone.bad,
              icon: Icons.ssid_chart_rounded,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: _loading && _data.isEmpty
              ? const FinancePane(
                  child: FinanceEmpty(title: '正在生成财务报表', loading: true),
                )
              : _error.isNotEmpty
              ? FinancePane(
                  child: FinanceEmpty(title: '加载失败', description: _error),
                )
              : _reportGrid(),
        ),
      ],
    );
  }

  Widget _reportGrid() {
    final rows = financeRows(_data['receivablePayable']);
    final cashFlow = financeRows(_data['cashFlow']);
    final receivableCard = _reportCard(
      title: '应收应付',
      hint: '按客户与供应商归集',
      icon: Icons.compare_arrows_rounded,
      child: rows.isEmpty
          ? const FinanceEmpty(
              title: '暂无往来余额',
              description: '完成销售或采购后按往来单位归集',
            )
          : _DynamicTable(
              rows: rows,
              columns: const [
                ('partyName', '往来单位', 160),
                ('partyType', '类型', 80),
                ('receivable', '应收', 110),
                ('payable', '应付', 110),
                ('balance', '余额', 110),
              ],
            ),
    );
    final cashFlowCard = _reportCard(
      title: '现金流',
      hint: '近 90 天进出',
      icon: Icons.waterfall_chart_rounded,
      child: cashFlow.isEmpty
          ? const FinanceEmpty(
              title: '暂无现金流',
              description: '登记收款、付款、费用或其他收入后生成',
            )
          : _DynamicTable(
              rows: cashFlow,
              columns: const [
                ('date', '日期', 110),
                ('inflow', '流入', 120),
                ('outflow', '流出', 120),
                ('net', '净额', 120),
              ],
            ),
    );
    final profitCard = _reportCard(
      title: '利润',
      hint: '收入 - 成本 - 费用',
      icon: Icons.trending_up_rounded,
      child: _KeyValueRows(data: _profit),
    );
    final balanceCard = _reportCard(
      title: '资产负债表',
      hint: '资产、负债与所有者权益',
      icon: Icons.account_balance_outlined,
      child: _KeyValueRows(data: _flattenBalance()),
    );

    return LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 900;
        if (!wide) {
          return SingleChildScrollView(
            child: Column(
              children: [
                SizedBox(height: 330, child: receivableCard),
                const SizedBox(height: 10),
                SizedBox(height: 300, child: cashFlowCard),
                const SizedBox(height: 10),
                SizedBox(height: 330, child: profitCard),
                const SizedBox(height: 10),
                SizedBox(height: 330, child: balanceCard),
              ],
            ),
          );
        }
        return SingleChildScrollView(
          child: Column(
            children: [
              SizedBox(
                height: 340,
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(flex: 3, child: receivableCard),
                    const SizedBox(width: 10),
                    Expanded(flex: 2, child: cashFlowCard),
                  ],
                ),
              ),
              const SizedBox(height: 10),
              SizedBox(
                height: 330,
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(flex: 3, child: profitCard),
                    const SizedBox(width: 10),
                    Expanded(flex: 2, child: balanceCard),
                  ],
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  Map<String, dynamic> _flattenBalance() {
    final out = <String, dynamic>{};
    final assets = _assets;
    final liabilities = _liabilities;
    if (assets.isNotEmpty) {
      out['资产 · 现金'] = assets['cash'];
      out['资产 · 库存'] = assets['inventory'];
      out['资产 · 应收'] = assets['receivable'];
      out['资产 · 合计'] = assets['total'];
    }
    if (liabilities.isNotEmpty) {
      out['负债 · 应付'] = liabilities['payable'];
      out['负债 · 合计'] = liabilities['total'];
    }
    out['所有者权益'] = _balance['equity'];
    final total = _balance['total'];
    if (total != null) out['资产 - 负债'] = total;
    return out;
  }

  Widget _reportCard({
    required String title,
    required String hint,
    required IconData icon,
    required Widget child,
    List<Widget> actions = const [],
  }) {
    return FinancePane(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            height: 40,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            color: AppColors.surfaceAlt,
            child: Row(
              children: [
                Icon(icon, size: 16, color: AppColors.brand),
                const SizedBox(width: 6),
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                const SizedBox(width: 7),
                Expanded(
                  child: Text(
                    hint,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 9.5, color: AppColors.faint),
                  ),
                ),
                ...actions,
              ],
            ),
          ),
          Expanded(child: child),
        ],
      ),
    );
  }
}

double mathMax0(double value) => value > 0 ? value : 0;

class _KeyValueRows extends StatelessWidget {
  const _KeyValueRows({required this.data});

  final Map<String, dynamic> data;

  @override
  Widget build(BuildContext context) {
    final entries = data.entries
        .where((entry) => !entry.key.startsWith('_'))
        .toList();
    if (entries.isEmpty) {
      return const FinanceEmpty(
        title: '暂无数据',
        description: '该维度尚未产生记录',
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      itemCount: entries.length,
      separatorBuilder: (_, _) =>
          const Divider(height: 1, color: AppColors.borderSoft),
      itemBuilder: (context, index) {
        final entry = entries[index];
        final value = entry.value;
        final label = financeLabel(entry.key);
        final isCount = entry.key.toLowerCase().contains('count');
        final display = value is num
            ? isCount
                  ? formatInt(value)
                  : formatMoney(value)
            : financeLooksNumeric(entry.key) &&
                    value != null &&
                    double.tryParse(value.toString()) != null
                ? formatMoney(double.parse(value.toString()))
                : financeText(value);
        final positive = value is num && value >= 0;
        return Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
                ),
              ),
              Text(
                display,
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w600,
                  color: isCount
                      ? AppColors.ink2
                      : positive
                      ? AppColors.success
                      : AppColors.danger,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _DynamicTable extends StatelessWidget {
  const _DynamicTable({required this.rows, required this.columns});

  final List<Map<String, dynamic>> rows;
  final List<(String, String, double)> columns;

  @override
  Widget build(BuildContext context) {
    final total = columns.fold<double>(0, (sum, column) => sum + column.$3);
    int flexOf(double width) => (width / total * 1000).round();
    return Column(
      children: [
        Container(
          height: 32,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          color: AppColors.surfaceAlt,
          child: Row(
            children: [
              for (final column in columns)
                Expanded(
                  flex: flexOf(column.$3),
                  child: Text(
                    column.$2,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 9.5,
                      fontWeight: FontWeight.w600,
                      color: AppColors.muted,
                    ),
                  ),
                ),
            ],
          ),
        ),
        const Divider(height: 1),
        Expanded(
          child: ListView.separated(
            itemCount: rows.length,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.borderSoft),
            itemBuilder: (context, index) {
              final row = rows[index];
              return Container(
                height: 42,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                child: Row(
                  children: [
                    for (final column in columns)
                      Expanded(
                        flex: flexOf(column.$3),
                        child: _cell(column.$1, row[column.$1]),
                      ),
                  ],
                ),
              );
            },
          ),
        ),
      ],
    );
  }

  Widget _cell(String key, dynamic value) {
    if (key == 'partyType') {
      final type = financeText(value);
      return Text(
        type == 'customer'
            ? '客户'
            : type == 'supplier'
            ? '供应商'
            : type,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: const TextStyle(fontSize: 10, color: AppColors.muted),
      );
    }
    if (value is num || (value != null && double.tryParse(value.toString()) != null)) {
      final amount = financeNum(value);
      return Text(
        key == 'date' ? formatDaySafe(value) : formatMoney(amount),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 10,
          fontWeight: FontWeight.w600,
          color: key == 'net' || key == 'balance'
              ? amount >= 0
                    ? AppColors.success
                    : AppColors.danger
              : AppColors.ink2,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      );
    }
    return Text(
      financeText(value),
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: const TextStyle(fontSize: 10, color: AppColors.ink2),
    );
  }
}

String formatDaySafe(dynamic value) {
  final raw = value?.toString() ?? '';
  final date = DateTime.tryParse(raw);
  return date == null ? raw : formatDay(date);
}

/* -------------------------------------------------------------------------- */
/*                                 财务搜索                                   */
/* -------------------------------------------------------------------------- */

class FinanceSearchView extends StatefulWidget {
  const FinanceSearchView({super.key, required this.controller});

  final AppController controller;

  @override
  State<FinanceSearchView> createState() => _FinanceSearchViewState();
}

class _FinanceSearchViewState extends State<FinanceSearchView> {
  static const _types = [
    ('payment', '收款'),
    ('paymentout', '付款'),
    ('expense', '费用支出'),
    ('otherincome', '其他收入'),
  ];

  String _entity = 'payment';
  List<Map<String, dynamic>> _rows = const [];
  int _page = 1;
  int _size = 10;
  int _count = 0;
  bool _loading = true;
  String _error = '';
  int _requestId = 0;

  String get _label => _types.firstWhere((item) => item.$1 == _entity).$2;

  int get _totalPages => _count <= 0 ? 1 : (_count / _size).ceil();

  double get _pageAmount =>
      _rows.fold(0, (sum, row) => sum + financeNum(row['amount']));

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = ++_requestId;
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final json = await widget.controller.api.getJson(
        '$_entity/list',
        query: {'page': '$_page', 'items': '$_size'},
      );
      if (!mounted || id != _requestId) return;
      final payload = FinanceListPayload.fromJson(
        json,
        page: _page,
        size: _size,
      );
      setState(() {
        _rows = payload.rows;
        _count = payload.count;
        _loading = false;
      });
    } catch (error) {
      if (!mounted || id != _requestId) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  void _switchType(String entity) {
    if (_entity == entity) return;
    setState(() {
      _entity = entity;
      _page = 1;
      _rows = const [];
      _count = 0;
    });
    _load();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '$_label记录',
              value: formatInt(_count),
              hint: '按当前类型检索',
              tone: FinanceTone.brand,
              icon: Icons.search_rounded,
            ),
            FinanceMetricSpec(
              label: '本页金额',
              value: formatMoney(_pageAmount),
              hint: '当前页记录合计',
              tone: _entity == 'payment' || _entity == 'otherincome'
                  ? FinanceTone.ok
                  : FinanceTone.warn,
              icon: Icons.payments_outlined,
            ),
            FinanceMetricSpec(
              label: '当前类型',
              value: _label,
              hint: '收款 / 付款 / 费用 / 其他收入',
              tone: FinanceTone.neutral,
              icon: Icons.tune_rounded,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 11, 16, 9),
                  child: FinanceModuleHeader(
                    title: '财务搜索',
                    subtitle: '按类型检索收款、付款、费用与其他收入',
                    count: _count,
                    actions: [
                      IconButton(
                        tooltip: '刷新',
                        onPressed: _loading ? null : _load,
                        icon: const Icon(Icons.refresh_rounded, size: 18),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 9),
                  child: Row(
                    children: [
                      for (final type in _types) ...[
                        FinanceChip(
                          label: type.$2,
                          selected: _entity == type.$1,
                          onTap: () => _switchType(type.$1),
                        ),
                        const SizedBox(width: 6),
                      ],
                      const Spacer(),
                      Text(
                        '本页合计 ${formatMoney(_pageAmount)}',
                        style: const TextStyle(
                          fontSize: 10.5,
                          color: AppColors.muted,
                        ),
                      ),
                    ],
                  ),
                ),
                if (_loading)
                  const SizedBox(
                    height: 2,
                    child: LinearProgressIndicator(minHeight: 2),
                  )
                else
                  const SizedBox(height: 2),
                Expanded(child: _table()),
                const Divider(height: 1),
                FinancePager(
                  page: _page,
                  totalPages: _totalPages,
                  size: _size,
                  onPrev: _page > 1 ? () => setState(() => _page--) : null,
                  onNext: _page < _totalPages
                      ? () => setState(() => _page++)
                      : null,
                  onSize: (size) => setState(() {
                    _size = size;
                    _page = 1;
                  }),
                  left: Text(
                    '当前「$_label」共 $_count 条',
                    style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _table() {
    if (_error.isNotEmpty) {
      return FinanceEmpty(title: '加载失败', description: _error);
    }
    if (_loading && _rows.isEmpty) {
      return FinanceEmpty(title: '正在加载$_label记录', loading: true);
    }
    if (_rows.isEmpty) {
      return FinanceEmpty(
        title: '没有$_label记录',
        description: '换个类型，或先在对应模块登记一笔',
      );
    }
    final headers = _headers();
    return Column(
      children: [
        FinanceTableHeader(
          cells: headers.$1,
          flex: headers.$2,
        ),
        const Divider(height: 1),
        Expanded(
          child: ListView.separated(
            itemCount: _rows.length,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.borderSoft),
            itemBuilder: (context, index) => _row(_rows[index]),
          ),
        ),
      ],
    );
  }

  (List<String>, List<int>) _headers() {
    return switch (_entity) {
      'paymentout' => (
        const ['单号', '日期', '收款方', '金额', '说明'],
        const [2, 2, 3, 2, 3],
      ),
      'expense' || 'otherincome' => (
        const ['名称', '日期', '金额', '说明'],
        const [3, 2, 2, 4],
      ),
      _ => (
        const ['单号', '日期', '金额', '说明'],
        const [2, 2, 2, 4],
      ),
    };
  }

  Widget _row(Map<String, dynamic> row) {
    final amount = financeNum(row['amount']);
    final isIncome = _entity == 'payment' || _entity == 'otherincome';
    return Container(
      height: 48,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Row(
        children: switch (_entity) {
          'paymentout' => [
            Expanded(
              flex: 2,
              child: _number(row['number']),
            ),
            Expanded(flex: 2, child: _date(row['date'])),
            Expanded(
              flex: 3,
              child: Text(
                financeText(row['payToName']),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 10.5, color: AppColors.ink2),
              ),
            ),
            Expanded(
              flex: 2,
              child: _amount(amount, false),
            ),
            Expanded(flex: 3, child: _description(row)),
          ],
          'expense' || 'otherincome' => [
            Expanded(
              flex: 3,
              child: Text(
                financeText(row['name']),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 11, color: AppColors.ink2),
              ),
            ),
            Expanded(flex: 2, child: _date(row['date'])),
            Expanded(flex: 2, child: _amount(amount, isIncome)),
            Expanded(flex: 4, child: _description(row)),
          ],
          _ => [
            Expanded(flex: 2, child: _number(row['number'])),
            Expanded(flex: 2, child: _date(row['date'])),
            Expanded(flex: 2, child: _amount(amount, true)),
            Expanded(flex: 4, child: _description(row)),
          ],
        },
      ),
    );
  }

  Widget _number(dynamic value) {
    return Text(
      financeNumberText(value),
      style: const TextStyle(
        fontSize: 10.5,
        fontWeight: FontWeight.w600,
        color: AppColors.ink,
        fontFamily: 'Consolas',
      ),
    );
  }

  Widget _date(dynamic value) {
    return Text(
      financeDay(value),
      style: const TextStyle(fontSize: 10, color: AppColors.faint),
    );
  }

  Widget _amount(double amount, bool income) {
    return Text(
      formatMoney(amount),
      style: TextStyle(
        fontSize: 11,
        fontWeight: FontWeight.w600,
        color: income ? AppColors.success : AppColors.warning,
      ),
    );
  }

  Widget _description(Map<String, dynamic> row) {
    return Text(
      financeText(row['description'], fallback: '—'),
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: const TextStyle(fontSize: 10, color: AppColors.muted),
    );
  }
}
