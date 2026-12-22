import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'sale_create_dialog.dart';
import 'theme.dart';

/* -------------------------------------------------------------------------- */
/* 客户管理                                                                     */
/* -------------------------------------------------------------------------- */

class SalesCustomerView extends StatefulWidget {
  const SalesCustomerView({super.key, required this.controller});

  final AppController controller;

  @override
  State<SalesCustomerView> createState() => _SalesCustomerViewState();
}

class _SalesCustomerViewState extends State<SalesCustomerView> {
  final TextEditingController _search = TextEditingController();
  List<Map<String, dynamic>> _rows = const [];
  bool _loading = true;
  String? _error;
  String _status = 'all';

  @override
  void initState() {
    super.initState();
    _search.addListener(_onSearch);
    _load();
  }

  void _onSearch() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final json = await widget.controller.api.getJson(
        'client/list',
        query: {'page': '1', 'items': '500'},
      );
      if (!mounted) return;
      setState(() {
        _rows = financeRows(json['result']);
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

  List<Map<String, dynamic>> get _filtered {
    var rows = _rows;
    if (_status == 'active') {
      rows = rows.where((row) => row['enabled'] != false).toList();
    } else if (_status == 'disabled') {
      rows = rows.where((row) => row['enabled'] == false).toList();
    }
    final keyword = _search.text.trim().toLowerCase();
    if (keyword.isNotEmpty) {
      rows = rows
          .where((row) {
            return '${financeText(row['name'], fallback: '')}'
                    '${financeText(row['phone'], fallback: '')}'
                    '${financeText(row['email'], fallback: '')}'
                .toLowerCase()
                .contains(keyword);
          })
          .toList();
    }
    return rows;
  }

  Future<void> _create() async {
    final saved = await showCustomerEditDialog(
      context,
      controller: widget.controller,
    );
    if (!mounted || saved != true) return;
    _snack('客户已创建');
    await _load();
  }

  Future<void> _edit(Map<String, dynamic> row) async {
    final saved = await showCustomerEditDialog(
      context,
      controller: widget.controller,
      row: row,
    );
    if (!mounted || saved != true) return;
    _snack('客户资料已更新');
    await _load();
  }

  Future<void> _delete(Map<String, dynamic> row) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除客户'),
        content: Text(
          '确定删除「${financeText(row['name'])}」？已有销售、发票等业务记录的客户无法删除。',
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      await widget.controller.api.deleteJson('client/delete/${row['_id']}');
      if (!mounted) return;
      _snack('客户已删除');
      await _load();
    } on ApiException catch (e) {
      if (mounted) _snack(e.message, error: true);
    }
  }

  void _snack(String message, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        behavior: SnackBarBehavior.floating,
        width: 420,
        backgroundColor: error ? AppColors.danger : AppColors.ink,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: '客户管理',
          subtitle: '企业客户资料唯一入口，查看全貌、编辑资料与删除',
          count: _rows.length,
          actions: [
            FilledButton.icon(
              onPressed: _create,
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 34),
                padding: const EdgeInsets.symmetric(horizontal: 12),
              ),
              icon: const Icon(Icons.add_rounded, size: 17),
              label: const Text('新建客户'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(14, 9, 14, 9),
                  child: Row(
                    children: [
                      SizedBox(
                        width: 260,
                        height: 32,
                        child: TextField(
                          controller: _search,
                          style: const TextStyle(fontSize: 12),
                          decoration: const InputDecoration(
                            hintText: '客户名称 / 电话 / 邮箱',
                            prefixIcon: Icon(Icons.search_rounded, size: 16),
                            contentPadding: EdgeInsets.symmetric(
                              horizontal: 9,
                              vertical: 7,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      FinanceChip(
                        label: '全部',
                        selected: _status == 'all',
                        count: _rows.length,
                        onTap: () => setState(() => _status = 'all'),
                      ),
                      const SizedBox(width: 6),
                      FinanceChip(
                        label: '合作中',
                        selected: _status == 'active',
                        onTap: () => setState(() => _status = 'active'),
                      ),
                      const SizedBox(width: 6),
                      FinanceChip(
                        label: '已停用',
                        selected: _status == 'disabled',
                        onTap: () => setState(() => _status = 'disabled'),
                      ),
                      const Spacer(),
                      Text(
                        '当前结果 ${_filtered.length} 位客户',
                        style: const TextStyle(
                          fontSize: 10,
                          color: AppColors.faint,
                        ),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1),
                const FinanceTableHeader(
                  cells: ['客户名称', '联系电话', '邮箱', '地区', '负责人', '合作状态', '操作'],
                  flex: [3, 2, 3, 1, 1, 1, 2],
                ),
                const Divider(height: 1),
                Expanded(child: _body()),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _body() {
    if (_loading && _rows.isEmpty) {
      return const FinanceEmpty(title: '正在加载客户', loading: true);
    }
    if (_error != null) {
      return FinanceEmpty(
        title: '客户加载失败',
        description: _error!,
        icon: Icons.cloud_off_outlined,
      );
    }
    final rows = _filtered;
    if (rows.isEmpty) {
      return const FinanceEmpty(
        title: '没有匹配的客户',
        description: '换个关键词，或先新建一位客户',
      );
    }
    return Scrollbar(
      child: ListView.builder(
        itemExtent: 52,
        itemCount: rows.length,
        itemBuilder: (context, index) {
          final row = rows[index];
          final enabled = row['enabled'] != false;
          return Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: () => showCustomerDetailDialog(
                context,
                controller: widget.controller,
                clientId: financeText(row['_id']),
              ),
              hoverColor: const Color(0xFFF4F8FF),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: const BoxDecoration(
                  border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
                ),
                child: Row(
                  children: [
                    Expanded(
                      flex: 3,
                      child: Row(
                        children: [
                          Container(
                            width: 7,
                            height: 7,
                            decoration: BoxDecoration(
                              color: enabled ? AppColors.success : AppColors.faint,
                              shape: BoxShape.circle,
                            ),
                          ),
                          const SizedBox(width: 7),
                          Expanded(
                            child: Text(
                              financeText(row['name']),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    Expanded(
                      flex: 2,
                      child: Text(
                        financeText(row['phone']),
                        style: AppText.number.copyWith(
                          fontSize: 10.5,
                          color: AppColors.muted,
                        ),
                      ),
                    ),
                    Expanded(
                      flex: 3,
                      child: Text(
                        financeText(row['email']),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 10.5,
                          color: AppColors.muted,
                        ),
                      ),
                    ),
                    Expanded(
                      child: Text(
                        financeText(row['country']),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 10.5,
                          color: AppColors.muted,
                        ),
                      ),
                    ),
                    Expanded(
                      child: Text(
                        financeText(row['assigned'], fallback: '未指派'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 10.5,
                          color: AppColors.muted,
                        ),
                      ),
                    ),
                    Expanded(
                      child: FinancePill(
                        text: enabled ? '合作中' : '已停用',
                        tone: enabled ? FinanceTone.ok : FinanceTone.neutral,
                      ),
                    ),
                    Expanded(
                      flex: 2,
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          TextButton(
                            onPressed: () => showCustomerDetailDialog(
                              context,
                              controller: widget.controller,
                              clientId: financeText(row['_id']),
                            ),
                            style: TextButton.styleFrom(
                              minimumSize: const Size(0, 28),
                              padding: const EdgeInsets.symmetric(horizontal: 5),
                              foregroundColor: AppColors.brand,
                            ),
                            child: const Text(
                              '详情',
                              style: TextStyle(fontSize: 10),
                            ),
                          ),
                          TextButton(
                            onPressed: () => _edit(row),
                            style: TextButton.styleFrom(
                              minimumSize: const Size(0, 28),
                              padding: const EdgeInsets.symmetric(horizontal: 5),
                            ),
                            child: const Text(
                              '编辑',
                              style: TextStyle(fontSize: 10),
                            ),
                          ),
                          TextButton(
                            onPressed: () => _delete(row),
                            style: TextButton.styleFrom(
                              minimumSize: const Size(0, 28),
                              padding: const EdgeInsets.symmetric(horizontal: 5),
                              foregroundColor: AppColors.danger,
                            ),
                            child: const Text(
                              '删除',
                              style: TextStyle(fontSize: 10),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

Future<bool?> showCustomerEditDialog(
  BuildContext context, {
  required AppController controller,
  Map<String, dynamic>? row,
}) {
  return showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (context) => _CustomerEditDialog(controller: controller, row: row),
  );
}

class _CustomerEditDialog extends StatefulWidget {
  const _CustomerEditDialog({required this.controller, this.row});

  final AppController controller;
  final Map<String, dynamic>? row;

  @override
  State<_CustomerEditDialog> createState() => _CustomerEditDialogState();
}

class _CustomerEditDialogState extends State<_CustomerEditDialog> {
  late final TextEditingController _name;
  late final TextEditingController _phone;
  late final TextEditingController _email;
  late final TextEditingController _country;
  late final TextEditingController _address;
  late bool _enabled;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final row = widget.row ?? const <String, dynamic>{};
    _name = TextEditingController(
      text: financeText(row['name'], fallback: ''),
    );
    _phone = TextEditingController(
      text: financeText(row['phone'], fallback: ''),
    );
    _email = TextEditingController(
      text: financeText(row['email'], fallback: ''),
    );
    _country = TextEditingController(
      text: financeText(row['country'], fallback: ''),
    );
    _address = TextEditingController(
      text: financeText(row['address'], fallback: ''),
    );
    _enabled = row['enabled'] != false;
  }

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    _email.dispose();
    _country.dispose();
    _address.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_name.text.trim().isEmpty) {
      setState(() => _error = '请填写客户名称');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    final body = {
      'name': _name.text.trim(),
      'phone': _phone.text.trim(),
      'email': _email.text.trim(),
      'country': _country.text.trim(),
      'address': _address.text.trim(),
      'enabled': _enabled,
    };
    try {
      if (widget.row == null) {
        await widget.controller.api.postJson('client/create', body: body);
      } else {
        await widget.controller.api.patchJson(
          'client/update/${widget.row!['_id']}',
          body: body,
        );
      }
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return FinanceDialogShell(
      title: widget.row == null ? '新建客户' : '编辑客户',
      subtitle: '字段分「基本信息 / 联系与地址」两组',
      width: 560,
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          OutlinedButton(
            onPressed: _saving ? null : () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          const SizedBox(width: 8),
          FilledButton(
            onPressed: _saving ? null : _submit,
            child: Text(
              _saving ? '保存中…' : (widget.row == null ? '创建' : '保存'),
            ),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _field('客户名称 *', _name, hint: '公司或个人名称'),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      '合作状态',
                      style: TextStyle(fontSize: 10.5, color: AppColors.muted),
                    ),
                    const SizedBox(height: 5),
                    Row(
                      children: [
                        FinanceChip(
                          label: '合作中',
                          selected: _enabled,
                          onTap: () => setState(() => _enabled = true),
                        ),
                        const SizedBox(width: 6),
                        FinanceChip(
                          label: '已停用',
                          selected: !_enabled,
                          onTap: () => setState(() => _enabled = false),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _field(
                  '地区',
                  _country,
                  hint: '省市或国家/地区',
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(child: _field('电话', _phone)),
              const SizedBox(width: 10),
              Expanded(child: _field('邮箱', _email)),
            ],
          ),
          const SizedBox(height: 10),
          _field('地址', _address, minLines: 2),
          if (_error != null) ...[
            const SizedBox(height: 10),
            Text(
              _error!,
              style: const TextStyle(fontSize: 11, color: AppColors.danger),
            ),
          ],
        ],
      ),
    );
  }

  Widget _field(
    String label,
    TextEditingController controller, {
    String? hint,
    int minLines = 1,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
        ),
        const SizedBox(height: 4),
        TextField(
          controller: controller,
          minLines: minLines,
          maxLines: minLines == 1 ? 1 : 3,
          style: const TextStyle(fontSize: 12),
          decoration: InputDecoration(hintText: hint),
        ),
      ],
    );
  }
}

Future<void> showCustomerDetailDialog(
  BuildContext context, {
  required AppController controller,
  required String clientId,
}) {
  return showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (context) =>
        _CustomerDetailDialog(controller: controller, clientId: clientId),
  );
}

class _CustomerDetailDialog extends StatefulWidget {
  const _CustomerDetailDialog({
    required this.controller,
    required this.clientId,
  });

  final AppController controller;
  final String clientId;

  @override
  State<_CustomerDetailDialog> createState() => _CustomerDetailDialogState();
}

class _CustomerDetailDialogState extends State<_CustomerDetailDialog> {
  Map<String, dynamic> _client = const {};
  List<Map<String, dynamic>> _sales = const [];
  List<Map<String, dynamic>> _opportunities = const [];
  List<Map<String, dynamic>> _payments = const [];
  List<Map<String, dynamic>> _notes = const [];
  bool _loading = true;
  String? _error;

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
      final results = await Future.wait([
        widget.controller.api.getJson('client/read/${widget.clientId}'),
        widget.controller.api.getJson(
          'sale/list',
          query: {'items': '100', 'client': widget.clientId},
        ),
        widget.controller.api.getJson(
          'opportunity/list',
          query: {'items': '100', 'client': widget.clientId},
        ),
        widget.controller.api.getJson(
          'payment/list',
          query: {'items': '100', 'client': widget.clientId},
        ),
        widget.controller.api.getJson(
          'opportunitynote/list',
          query: {'items': '100', 'client': widget.clientId},
        ),
      ]);
      if (!mounted) return;
      setState(() {
        _client = financeMap(results[0]['result']);
        _sales = financeRows(results[1]['result']);
        _opportunities = financeRows(results[2]['result']);
        _payments = financeRows(results[3]['result']);
        _notes = financeRows(results[4]['result']);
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

  double get _turnover => _sales
      .where((sale) => financeText(sale['status']) != 'cancelled')
      .fold(0, (sum, sale) => sum + financeNum(sale['totalAmount']));

  double get _outstanding => _sales.fold(0, (sum, sale) {
    final open = financeNum(sale['totalAmount']) -
        financeNum(sale['paidAmount']) -
        financeNum(sale['returnDeducted']);
    return sum + (open > 0 ? open : 0);
  });

  double get _pipeline => _opportunities
      .where((opportunity) => financeText(opportunity['stage']) != 'lost')
      .fold(0, (sum, opportunity) => sum + financeNum(opportunity['amount']));

  int get _openOrders => _sales
      .where((sale) => !const ['completed', 'cancelled'].contains(financeText(sale['status'])))
      .length;

  List<Map<String, dynamic>> get _activity {
    final items = <Map<String, dynamic>>[];
    for (final note in _notes) {
      items.add({
        'time': financeText(note['date'], fallback: financeText(note['created'])),
        'title': financeText(note['content']),
        'meta': financeText(note['type'], fallback: '沟通'),
        'tone': FinanceTone.warn,
      });
    }
    for (final sale in _sales) {
      items.add({
        'time': financeText(sale['date'], fallback: financeText(sale['created'])),
        'title': '创建销售单 #${financeNumberText(sale['number'])}',
        'meta': formatMoney(financeNum(sale['totalAmount'])),
        'tone': FinanceTone.brand,
      });
    }
    for (final payment in _payments) {
      items.add({
        'time': financeText(payment['date'], fallback: financeText(payment['created'])),
        'title': '登记收款 ${formatMoney(financeNum(payment['amount']))}',
        'meta': financeText(payment['description'], fallback: '回款登记'),
        'tone': FinanceTone.ok,
      });
    }
    items.sort((a, b) {
      final left = financeText(a['time'], fallback: '');
      final right = financeText(b['time'], fallback: '');
      return right.compareTo(left);
    });
    return items.take(12).toList();
  }

  @override
  Widget build(BuildContext context) {
    final enabled = _client['enabled'] != false;
    return FinanceDialogShell(
      title: financeText(_client['name'], fallback: '客户详情'),
      subtitle:
          '${financeText(_client['phone'])} · ${financeText(_client['email'])} · '
          '${_client['enabled'] == false ? '已停用' : '合作中'}',
      width: 860,
      footer: Row(
        children: [
          if (_client['address'] != null)
            Expanded(
              child: Text(
                '地址：${financeText(_client['address'])}',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
              ),
            )
          else
            const Spacer(),
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('关闭'),
          ),
          const SizedBox(width: 8),
          FilledButton(
            onPressed: () async {
              final saved = await showCustomerEditDialog(
                context,
                controller: widget.controller,
                row: _client,
              );
              if (saved == true) await _load();
            },
            child: const Text('编辑资料'),
          ),
        ],
      ),
      child: _loading
          ? const SizedBox(
              height: 260,
              child: FinanceEmpty(title: '正在加载客户全貌', loading: true),
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Text(
                      _error!,
                      style: const TextStyle(
                        fontSize: 10.5,
                        color: AppColors.danger,
                      ),
                    ),
                  ),
                FinanceMetricStrip(
                  metrics: [
                    FinanceMetricSpec(
                      label: '累计成交',
                      value: formatMoney(_turnover),
                      hint: '${_sales.length} 张销售单',
                      tone: FinanceTone.brand,
                      icon: Icons.trending_up_rounded,
                    ),
                    FinanceMetricSpec(
                      label: '应收未收',
                      value: formatMoney(_outstanding),
                      hint: '未结销售单合计',
                      tone: _outstanding > 0 ? FinanceTone.warn : FinanceTone.ok,
                      icon: Icons.request_quote_outlined,
                    ),
                    FinanceMetricSpec(
                      label: '商机管道',
                      value: formatMoney(_pipeline),
                      hint: '${_opportunities.length} 个商机',
                      tone: FinanceTone.neutral,
                      icon: Icons.view_kanban_outlined,
                    ),
                    FinanceMetricSpec(
                      label: '进行中订单',
                      value: '$_openOrders',
                      hint: enabled ? '客户合作中' : '客户已停用',
                      tone: FinanceTone.ok,
                      icon: Icons.receipt_long_outlined,
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      flex: 3,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const Text(
                            '销售单',
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 5),
                          Container(
                            constraints: const BoxConstraints(maxHeight: 280),
                            decoration: BoxDecoration(
                              border: Border.all(color: AppColors.border),
                              borderRadius: BorderRadius.circular(7),
                            ),
                            clipBehavior: Clip.antiAlias,
                            child: _sales.isEmpty
                                ? const SizedBox(
                                    height: 90,
                                    child: FinanceEmpty(title: '暂无销售单'),
                                  )
                                : ListView.builder(
                                    shrinkWrap: true,
                                    itemCount: _sales.length,
                                    itemExtent: 40,
                                    itemBuilder: (context, index) {
                                      final sale = _sales[index];
                                      return Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 9,
                                        ),
                                        decoration: const BoxDecoration(
                                          border: Border(
                                            bottom: BorderSide(
                                              color: AppColors.borderSoft,
                                            ),
                                          ),
                                        ),
                                        child: Row(
                                          children: [
                                            SizedBox(
                                              width: 72,
                                              child: Text(
                                                '#${financeNumberText(sale['number'])}',
                                                style: AppText.mono.copyWith(
                                                  fontSize: 10,
                                                ),
                                              ),
                                            ),
                                            Expanded(
                                              child: Text(
                                                financeDay(sale['date']),
                                                style: TextStyle(
                                                  fontSize: 9.5,
                                                  color: AppColors.muted,
                                                ),
                                              ),
                                            ),
                                            Text(
                                              formatMoney(
                                                financeNum(sale['totalAmount']),
                                              ),
                                              style: AppText.number.copyWith(
                                                fontSize: 10.5,
                                                fontWeight: FontWeight.w600,
                                              ),
                                            ),
                                          ],
                                        ),
                                      );
                                    },
                                  ),
                          ),
                          const SizedBox(height: 10),
                          const Text(
                            '最近往来',
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 5),
                          Container(
                            constraints: const BoxConstraints(maxHeight: 250),
                            decoration: BoxDecoration(
                              border: Border.all(color: AppColors.border),
                              borderRadius: BorderRadius.circular(7),
                            ),
                            clipBehavior: Clip.antiAlias,
                            child: _activity.isEmpty
                                ? const SizedBox(
                                    height: 90,
                                    child: FinanceEmpty(title: '暂无往来记录'),
                                  )
                                : ListView.builder(
                                    shrinkWrap: true,
                                    itemExtent: 38,
                                    itemCount: _activity.length,
                                    itemBuilder: (context, index) {
                                      final item = _activity[index];
                                      return Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 9,
                                        ),
                                        decoration: const BoxDecoration(
                                          border: Border(
                                            bottom: BorderSide(
                                              color: AppColors.borderSoft,
                                            ),
                                          ),
                                        ),
                                        child: Row(
                                          children: [
                                            Container(
                                              width: 6,
                                              height: 6,
                                              decoration: BoxDecoration(
                                                color: financeToneColor(
                                                  item['tone']! as FinanceTone,
                                                ),
                                                shape: BoxShape.circle,
                                              ),
                                            ),
                                            const SizedBox(width: 7),
                                            Expanded(
                                              child: Text(
                                                financeText(item['title']),
                                                maxLines: 1,
                                                overflow: TextOverflow.ellipsis,
                                                style: const TextStyle(
                                                  fontSize: 10,
                                                ),
                                              ),
                                            ),
                                            Text(
                                              financeDay(item['time']),
                                              style: const TextStyle(
                                                fontSize: 9,
                                                color: AppColors.faint,
                                              ),
                                            ),
                                          ],
                                        ),
                                      );
                                    },
                                  ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      flex: 2,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const Text(
                            '商机',
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 5),
                          Container(
                            constraints: const BoxConstraints(maxHeight: 150),
                            decoration: BoxDecoration(
                              border: Border.all(color: AppColors.border),
                              borderRadius: BorderRadius.circular(7),
                            ),
                            clipBehavior: Clip.antiAlias,
                            child: _opportunities.isEmpty
                                ? const SizedBox(
                                    height: 80,
                                    child: FinanceEmpty(title: '暂无商机'),
                                  )
                                : ListView.builder(
                                    shrinkWrap: true,
                                    itemCount: _opportunities.length,
                                    itemExtent: 40,
                                    itemBuilder: (context, index) {
                                      final opp = _opportunities[index];
                                      return Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 9,
                                        ),
                                        decoration: const BoxDecoration(
                                          border: Border(
                                            bottom: BorderSide(
                                              color: AppColors.borderSoft,
                                            ),
                                          ),
                                        ),
                                        child: Row(
                                          children: [
                                            Expanded(
                                              child: Text(
                                                financeText(opp['name']),
                                                maxLines: 1,
                                                overflow: TextOverflow.ellipsis,
                                                style: const TextStyle(
                                                  fontSize: 10,
                                                ),
                                              ),
                                            ),
                                            Text(
                                              formatMoney(
                                                financeNum(opp['amount']),
                                              ),
                                              style: AppText.number.copyWith(
                                                fontSize: 10,
                                              ),
                                            ),
                                          ],
                                        ),
                                      );
                                    },
                                  ),
                          ),
                          const SizedBox(height: 10),
                          const Text(
                            '客户资料',
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 5),
                          FinanceFieldTile(
                            label: '地区',
                            value: financeText(_client['country']),
                          ),
                          const SizedBox(height: 5),
                          FinanceFieldTile(
                            label: '地址',
                            value: financeText(_client['address']),
                          ),
                          const SizedBox(height: 5),
                          FinanceFieldTile(
                            label: '负责人',
                            value: financeText(_client['assigned'], fallback: '未指派'),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ],
            ),
    );
  }
}

/* -------------------------------------------------------------------------- */
/* 商机看板                                                                     */
/* -------------------------------------------------------------------------- */

typedef _StageSpec = ({String key, String label, int probability, Color color});

const List<_StageSpec> _stages = [
  (key: 'lead', label: '线索', probability: 10, color: Color(0xFF5B8DEF)),
  (key: 'qualified', label: '初步接洽', probability: 30, color: Color(0xFF5BA8D6)),
  (key: 'proposal', label: '方案报价', probability: 50, color: Color(0xFF7B74E8)),
  (key: 'negotiation', label: '商务谈判', probability: 70, color: Color(0xFFE3A12C)),
  (key: 'won', label: '赢单', probability: 100, color: Color(0xFF2F9E6B)),
];

const _StageSpec _lostStage = (
  key: 'lost',
  label: '输单',
  probability: 0,
  color: Color(0xFFD45757),
);

_StageSpec _stageOf(String key) {
  if (key == 'lost') return _lostStage;
  return _stages.firstWhere(
    (stage) => stage.key == key,
    orElse: () => _stages.first,
  );
}

class SalesOpportunityBoardView extends StatefulWidget {
  const SalesOpportunityBoardView({super.key, required this.controller});

  final AppController controller;

  @override
  State<SalesOpportunityBoardView> createState() =>
      _SalesOpportunityBoardViewState();
}

class _SalesOpportunityBoardViewState
    extends State<SalesOpportunityBoardView> {
  final ScrollController _boardScroll = ScrollController();
  List<Map<String, dynamic>> _rows = const [];
  List<Map<String, dynamic>> _clients = const [];
  bool _loading = true;
  bool _showLost = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _boardScroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait([
        widget.controller.api.getJson(
          'opportunity/list',
          query: {'items': '200', 'sortBy': 'amount', 'sortValue': '-1'},
        ),
        widget.controller.api.getJson(
          'client/list',
          query: {'items': '200'},
        ),
      ]);
      if (!mounted) return;
      setState(() {
        _rows = financeRows(results[0]['result']);
        _clients = financeRows(results[1]['result']);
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

  List<Map<String, dynamic>> _rowsFor(String stage) {
    return _rows
        .where(
          (row) => financeText(row['stage'], fallback: 'lead') == stage,
        )
        .toList();
  }

  double get _pipeline => _rows
      .where((row) => !const ['won', 'lost'].contains(financeText(row['stage'])))
      .fold(0, (sum, row) => sum + financeNum(row['amount']));

  double get _weighted => _rows
      .where((row) => !const ['won', 'lost'].contains(financeText(row['stage'])))
      .fold(
        0,
        (sum, row) =>
            sum +
            financeNum(row['amount']) * financeNum(row['probability']) / 100,
      );

  double get _wonAmount => _rows
      .where((row) => financeText(row['stage']) == 'won')
      .fold(0, (sum, row) => sum + financeNum(row['amount']));

  int get _wonCount => _rows
      .where((row) => financeText(row['stage']) == 'won')
      .length;

  int get _lostCount => _rows
      .where((row) => financeText(row['stage']) == 'lost')
      .length;

  Future<void> _create() async {
    final saved = await showOpportunityEditDialog(
      context,
      controller: widget.controller,
      clients: _clients,
    );
    if (!mounted || saved != true) return;
    await _load();
  }

  Future<void> _move(Map<String, dynamic> row, String stage) async {
    if (financeText(row['stage'], fallback: 'lead') == stage) return;
    String? lostReason;
    if (stage == 'lost') {
      lostReason = await _askLostReason();
      if (lostReason == null || !mounted) return;
    }
    final id = financeText(row['_id']);
    try {
      await widget.controller.api.patchJson(
        'opportunity/update/$id',
        body: {
          'stage': stage,
          'probability': _stageOf(stage).probability,
          'stageChangedAt': DateTime.now().toUtc().toIso8601String(),
          if (lostReason != null) 'lostReason': lostReason,
        },
      );
      if (!mounted) return;
      setState(() {
        _rows = _rows
            .map(
              (item) => financeText(item['_id']) == id
                  ? {...item, 'stage': stage}
                  : item,
            )
            .toList();
      });
      await _logStage(row, stage, lostReason);
    } on ApiException catch (e) {
      if (!mounted) return;
      _snack(e.message, error: true);
      await _load();
    }
  }

  Future<String?> _askLostReason() async {
    final controller = TextEditingController();
    final result = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('标记输单'),
        content: TextField(
          controller: controller,
          autofocus: true,
          minLines: 2,
          maxLines: 3,
          decoration: const InputDecoration(
            labelText: '输单原因（必填）',
            hintText: '价格、交期、竞品等原因',
          ),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () {
              final reason = controller.text.trim();
              if (reason.isEmpty) return;
              Navigator.of(context).pop(reason);
            },
            child: const Text('确认输单'),
          ),
        ],
      ),
    );
    controller.dispose();
    return result;
  }

  Future<void> _logStage(
    Map<String, dynamic> row,
    String stage,
    String? reason,
  ) async {
    final client = financeMap(row['client']);
    try {
      await widget.controller.api.postJson(
        'opportunitynote/create',
        body: {
          'opportunity': financeText(row['_id']),
          'client': financeText(client['_id'], fallback: ''),
          'type': 'stage',
          'content':
              '阶段推进：「${_stageOf(financeText(row['stage'])).label}」→「${_stageOf(stage).label}」',
          'result': reason,
          'owner': row['owner'],
          'date': DateTime.now().toUtc().toIso8601String(),
        },
      );
    } catch (_) {
      // 留痕失败不影响阶段推进主流程。
    }
  }

  void _snack(String message, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        behavior: SnackBarBehavior.floating,
        width: 420,
        backgroundColor: error ? AppColors.danger : AppColors.ink,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: '商机看板',
          subtitle: '拖动商机卡片推进阶段，赢单可直接转销售订单',
          count: _rows.length,
          actions: [
            FinanceChip(
              label: _showLost ? '隐藏输单' : '显示输单',
              selected: _showLost,
              onTap: () => setState(() => _showLost = !_showLost),
            ),
            const SizedBox(width: 8),
            FilledButton.icon(
              onPressed: _create,
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 34),
                padding: const EdgeInsets.symmetric(horizontal: 12),
              ),
              icon: const Icon(Icons.add_rounded, size: 17),
              label: const Text('新建商机'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '进行中管道',
              value: formatMoney(_pipeline),
              hint: '排除赢单/输单',
              tone: FinanceTone.brand,
              icon: Icons.filter_alt_outlined,
            ),
            FinanceMetricSpec(
              label: '加权预测',
              value: formatMoney(_weighted),
              hint: '按阶段概率折算',
              tone: FinanceTone.ok,
              icon: Icons.insights_rounded,
            ),
            FinanceMetricSpec(
              label: '赢单金额',
              value: formatMoney(_wonAmount),
              hint: '$_wonCount 个赢单 · $_lostCount 个输单',
              tone: FinanceTone.neutral,
              icon: Icons.emoji_events_outlined,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(child: _board()),
      ],
    );
  }

  Widget _board() {
    if (_loading && _rows.isEmpty) {
      return const FinanceEmpty(title: '正在加载商机', loading: true);
    }
    if (_error != null) {
      return FinanceEmpty(
        title: '商机加载失败',
        description: _error!,
        icon: Icons.cloud_off_outlined,
      );
    }
    final stages = [
      ..._stages,
      if (_showLost) _lostStage,
    ];
    return Scrollbar(
      controller: _boardScroll,
      thumbVisibility: true,
      scrollbarOrientation: ScrollbarOrientation.bottom,
      child: SingleChildScrollView(
        controller: _boardScroll,
        scrollDirection: Axis.horizontal,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final stage in stages) ...[
              _column(stage),
              const SizedBox(width: 8),
            ],
          ],
        ),
      ),
    );
  }

  Widget _column(_StageSpec stage) {
    final rows = _rowsFor(stage.key);
    final amount = rows.fold(0.0, (sum, row) => sum + financeNum(row['amount']));
    return DragTarget<Map<String, dynamic>>(
      onAcceptWithDetails: (details) => _move(details.data, stage.key),
      builder: (context, candidates, rejected) {
        final active = candidates.isNotEmpty;
        return Container(
          width: 214,
          decoration: BoxDecoration(
            color: active ? AppColors.brandSoft : AppColors.surface,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(
              color: active ? AppColors.brand : AppColors.border,
            ),
          ),
          clipBehavior: Clip.antiAlias,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 10, 10, 8),
                child: Row(
                  children: [
                    Container(
                      width: 3,
                      height: 15,
                      decoration: BoxDecoration(
                        color: stage.color,
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                    const SizedBox(width: 7),
                    Expanded(
                      child: Text(
                        stage.label,
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                    FinancePill(text: '${rows.length}', tone: FinanceTone.neutral),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 0, 12, 7),
                child: Text(
                  formatMoney(amount),
                  style: AppText.number.copyWith(
                    fontSize: 9.5,
                    color: AppColors.faint,
                  ),
                ),
              ),
              const Divider(height: 1),
              Expanded(
                child: rows.isEmpty
                    ? Center(
                        child: Text(
                          '拖动商机到这里',
                          style: TextStyle(
                            fontSize: 10,
                            color: active ? AppColors.brand : AppColors.faint,
                          ),
                        ),
                      )
                    : Scrollbar(
                        child: ListView.separated(
                          padding: const EdgeInsets.fromLTRB(8, 8, 8, 8),
                          itemCount: rows.length,
                          separatorBuilder: (_, _) => const SizedBox(height: 7),
                          itemBuilder: (context, index) =>
                              _opportunityCard(rows[index], stage),
                        ),
                      ),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _opportunityCard(Map<String, dynamic> row, _StageSpec stage) {
    final client = financeMap(row['client']);
    final card = Container(
      padding: const EdgeInsets.fromLTRB(10, 9, 10, 8),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.border),
        boxShadow: const [
          BoxShadow(
            color: Color(0x08000000),
            blurRadius: 6,
            offset: Offset(0, 2),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            financeText(row['name'], fallback: '未命名商机'),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w600,
              height: 1.3,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            financeText(client['name'], fallback: '未关联客户'),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 9.5, color: AppColors.muted),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              Text(
                formatMoney(financeNum(row['amount'])),
                style: AppText.number.copyWith(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  color: stage.color,
                ),
              ),
              const Spacer(),
              Text(
                '${financeInt(row['probability'])}%',
                style: AppText.number.copyWith(
                  fontSize: 9.5,
                  color: AppColors.faint,
                ),
              ),
            ],
          ),
          if (financeText(row['owner'], fallback: '').isNotEmpty) ...[
            const SizedBox(height: 4),
            Row(
              children: [
                const Icon(
                  Icons.person_outline_rounded,
                  size: 11,
                  color: AppColors.faint,
                ),
                const SizedBox(width: 3),
                Text(
                  financeText(row['owner']),
                  style: const TextStyle(fontSize: 9, color: AppColors.faint),
                ),
              ],
            ),
          ],
        ],
      ),
    );
    return Draggable<Map<String, dynamic>>(
      data: row,
      feedback: Material(
        color: Colors.transparent,
        child: SizedBox(width: 198, child: Opacity(opacity: 0.88, child: card)),
      ),
      childWhenDragging: Opacity(opacity: 0.35, child: card),
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: () => _openDetail(row),
        child: card,
      ),
    );
  }

  Future<void> _openDetail(Map<String, dynamic> row) async {
    await showOpportunityDetailDialog(
      context,
      controller: widget.controller,
      row: row,
    );
    if (mounted) await _load();
  }
}

Future<bool?> showOpportunityEditDialog(
  BuildContext context, {
  required AppController controller,
  required List<Map<String, dynamic>> clients,
  Map<String, dynamic>? row,
}) {
  return showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (context) => _OpportunityEditDialog(
      controller: controller,
      clients: clients,
      row: row,
    ),
  );
}

class _OpportunityEditDialog extends StatefulWidget {
  const _OpportunityEditDialog({
    required this.controller,
    required this.clients,
    this.row,
  });

  final AppController controller;
  final List<Map<String, dynamic>> clients;
  final Map<String, dynamic>? row;

  @override
  State<_OpportunityEditDialog> createState() => _OpportunityEditDialogState();
}

class _OpportunityEditDialogState extends State<_OpportunityEditDialog> {
  late final TextEditingController _name;
  late final TextEditingController _amount;
  late final TextEditingController _owner;
  late final TextEditingController _source;
  late final TextEditingController _note;
  late final TextEditingController _expected;
  String _clientId = '';
  String _stage = 'lead';
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final row = widget.row ?? const <String, dynamic>{};
    final client = financeMap(row['client']);
    _name = TextEditingController(
      text: financeText(row['name'], fallback: ''),
    );
    _amount = TextEditingController(
      text: row['amount'] == null ? '' : '${row['amount']}',
    );
    _owner = TextEditingController(
      text: financeText(row['owner'], fallback: ''),
    );
    _source = TextEditingController(
      text: financeText(row['source'], fallback: ''),
    );
    _note = TextEditingController(
      text: financeText(row['note'], fallback: ''),
    );
    _expected = TextEditingController(
      text: row['expectedDate'] == null
          ? ''
          : financeDay(row['expectedDate']),
    );
    _clientId = financeText(client['_id'], fallback: '');
    _stage = financeText(row['stage'], fallback: 'lead');
  }

  @override
  void dispose() {
    _name.dispose();
    _amount.dispose();
    _owner.dispose();
    _source.dispose();
    _note.dispose();
    _expected.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_name.text.trim().isEmpty) {
      setState(() => _error = '请填写商机名称');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    final body = {
      'name': _name.text.trim(),
      'client': _clientId.isEmpty ? null : _clientId,
      'amount': double.tryParse(_amount.text.trim()) ?? 0,
      'expectedDate': _expected.text.trim().isEmpty
          ? null
          : '${_expected.text.trim()}T00:00:00.000Z',
      'owner': _owner.text.trim(),
      'source': _source.text.trim(),
      'note': _note.text.trim(),
      'stage': _stage,
      'probability': _stageOf(_stage).probability,
    };
    try {
      if (widget.row == null) {
        await widget.controller.api.postJson('opportunity/create', body: body);
      } else {
        await widget.controller.api.patchJson(
          'opportunity/update/${widget.row!['_id']}',
          body: body,
        );
      }
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return FinanceDialogShell(
      title: widget.row == null ? '新建商机' : '编辑商机',
      subtitle: '商机名称、金额、阶段与预计成交日期',
      width: 620,
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          OutlinedButton(
            onPressed: _saving ? null : () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          const SizedBox(width: 8),
          FilledButton(
            onPressed: _saving ? null : _submit,
            child: Text(_saving ? '保存中…' : '保存'),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _field('商机名称 *', _name, hint: '如：华南区年度采购'),
          const SizedBox(height: 9),
          Row(
            children: [
              Expanded(child: _clientDropdown()),
              const SizedBox(width: 9),
              Expanded(child: _field('预计金额', _amount, number: true)),
            ],
          ),
          const SizedBox(height: 9),
          Row(
            children: [
              Expanded(child: _stageDropdown()),
              const SizedBox(width: 9),
              Expanded(child: _field('预计成交日期', _expected, hint: 'YYYY-MM-DD')),
            ],
          ),
          const SizedBox(height: 9),
          Row(
            children: [
              Expanded(child: _field('负责人', _owner)),
              const SizedBox(width: 9),
              Expanded(child: _field('来源', _source, hint: '转介绍 / 官网 / 展会')),
            ],
          ),
          const SizedBox(height: 9),
          _field('备注', _note, minLines: 2),
          if (_error != null) ...[
            const SizedBox(height: 9),
            Text(
              _error!,
              style: const TextStyle(fontSize: 11, color: AppColors.danger),
            ),
          ],
        ],
      ),
    );
  }

  Widget _clientDropdown() {
    final effective = widget.clients.any(
      (client) => financeText(client['_id']) == _clientId,
    )
        ? _clientId
        : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          '关联客户',
          style: TextStyle(fontSize: 10.5, color: AppColors.muted),
        ),
        const SizedBox(height: 4),
        Container(
          height: 38,
          padding: const EdgeInsets.symmetric(horizontal: 9),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: AppColors.border),
          ),
          child: DropdownButtonHideUnderline(
            child: DropdownButton<String>(
              value: effective,
              isExpanded: true,
              hint: const Text(
                '选择客户',
                style: TextStyle(fontSize: 11.5, color: AppColors.faint),
              ),
              style: const TextStyle(fontSize: 11.5, color: AppColors.ink),
              items: [
                for (final client in widget.clients)
                  DropdownMenuItem(
                    value: financeText(client['_id']),
                    child: Text(
                      financeText(client['name']),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
              ],
              onChanged: (value) {
                if (value != null) setState(() => _clientId = value);
              },
            ),
          ),
        ),
      ],
    );
  }

  Widget _stageDropdown() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          '阶段',
          style: TextStyle(fontSize: 10.5, color: AppColors.muted),
        ),
        const SizedBox(height: 4),
        Container(
          height: 38,
          padding: const EdgeInsets.symmetric(horizontal: 9),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: AppColors.border),
          ),
          child: DropdownButtonHideUnderline(
            child: DropdownButton<String>(
              value: _stage,
              isExpanded: true,
              style: const TextStyle(fontSize: 11.5, color: AppColors.ink),
              items: [
                for (final stage in [..._stages, _lostStage])
                  DropdownMenuItem(
                    value: stage.key,
                    child: Text(stage.label),
                  ),
              ],
              onChanged: (value) {
                if (value != null) setState(() => _stage = value);
              },
            ),
          ),
        ),
      ],
    );
  }

  Widget _field(
    String label,
    TextEditingController controller, {
    String? hint,
    int minLines = 1,
    bool number = false,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
        ),
        const SizedBox(height: 4),
        TextField(
          controller: controller,
          minLines: minLines,
          maxLines: minLines == 1 ? 1 : 3,
          keyboardType: number
              ? const TextInputType.numberWithOptions(decimal: true)
              : TextInputType.text,
          style: const TextStyle(fontSize: 12),
          decoration: InputDecoration(hintText: hint),
        ),
      ],
    );
  }
}

Future<void> showOpportunityDetailDialog(
  BuildContext context, {
  required AppController controller,
  required Map<String, dynamic> row,
}) {
  return showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (context) =>
        _OpportunityDetailDialog(controller: controller, row: row),
  );
}

class _OpportunityDetailDialog extends StatefulWidget {
  const _OpportunityDetailDialog({
    required this.controller,
    required this.row,
  });

  final AppController controller;
  final Map<String, dynamic> row;

  @override
  State<_OpportunityDetailDialog> createState() =>
      _OpportunityDetailDialogState();
}

class _OpportunityDetailDialogState extends State<_OpportunityDetailDialog> {
  final TextEditingController _content = TextEditingController();
  final TextEditingController _result = TextEditingController();
  final TextEditingController _nextAction = TextEditingController();
  List<Map<String, dynamic>> _notes = const [];
  String _type = 'call';
  bool _loading = true;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadNotes();
  }

  @override
  void dispose() {
    _content.dispose();
    _result.dispose();
    _nextAction.dispose();
    super.dispose();
  }

  Future<void> _loadNotes() async {
    try {
      final json = await widget.controller.api.getJson(
        'opportunitynote/list',
        query: {
          'opportunity': financeText(widget.row['_id']),
          'items': '50',
          'sortBy': 'date',
          'sortValue': '-1',
        },
      );
      if (!mounted) return;
      setState(() {
        _notes = financeRows(json['result']);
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

  Future<void> _addNote() async {
    if (_content.text.trim().isEmpty) {
      setState(() => _error = '请填写跟进内容');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    final client = financeMap(widget.row['client']);
    try {
      await widget.controller.api.postJson(
        'opportunitynote/create',
        body: {
          'opportunity': financeText(widget.row['_id']),
          'client': financeText(client['_id'], fallback: ''),
          'type': _type,
          'content': _content.text.trim(),
          'result': _result.text.trim().isEmpty ? null : _result.text.trim(),
          'nextAction':
              _nextAction.text.trim().isEmpty ? null : _nextAction.text.trim(),
          'owner': widget.row['owner'],
          'date': DateTime.now().toUtc().toIso8601String(),
        },
      );
      _content.clear();
      _result.clear();
      _nextAction.clear();
      await _loadNotes();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e.message;
      });
    }
  }

  Future<void> _advance() async {
    final current = financeText(widget.row['stage'], fallback: 'lead');
    final index = _stages.indexWhere((stage) => stage.key == current);
    if (index < 0 || index >= _stages.length - 1) return;
    final next = _stages[index + 1];
    try {
      await widget.controller.api.patchJson(
        'opportunity/update/${widget.row['_id']}',
        body: {
          'stage': next.key,
          'probability': next.probability,
          'stageChangedAt': DateTime.now().toUtc().toIso8601String(),
        },
      );
      if (!mounted) return;
      setState(() {
        widget.row['stage'] = next.key;
        widget.row['probability'] = next.probability;
      });
      await _addStageNote(current, next.key);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _addStageNote(String from, String to) async {
    final client = financeMap(widget.row['client']);
    try {
      await widget.controller.api.postJson(
        'opportunitynote/create',
        body: {
          'opportunity': financeText(widget.row['_id']),
          'client': financeText(client['_id'], fallback: ''),
          'type': 'stage',
          'content':
              '阶段推进：「${_stageOf(from).label}」→「${_stageOf(to).label}」',
          'owner': widget.row['owner'],
          'date': DateTime.now().toUtc().toIso8601String(),
        },
      );
      await _loadNotes();
    } catch (_) {}
  }

  Future<void> _edit() async {
    final clients = await _loadClients();
    if (!mounted) return;
    final saved = await showOpportunityEditDialog(
      context,
      controller: widget.controller,
      clients: clients,
      row: widget.row,
    );
    if (saved == true && mounted) Navigator.of(context).pop();
  }

  Future<List<Map<String, dynamic>>> _loadClients() async {
    try {
      final json = await widget.controller.api.getJson(
        'client/list',
        query: {'items': '200'},
      );
      return financeRows(json['result']);
    } catch (_) {
      return const [];
    }
  }

  Future<void> _delete() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除商机'),
        content: Text('确认删除商机「${financeText(widget.row['name'])}」？'),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      await widget.controller.api.deleteJson(
        'opportunity/delete/${widget.row['_id']}',
      );
      if (mounted) Navigator.of(context).pop();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _toSale() async {
    final client = financeMap(widget.row['client']);
    final clientId = financeText(client['_id'], fallback: '');
    final result = await showSaleCreateDialog(
      context,
      controller: widget.controller,
      initialClientId: clientId.isEmpty ? null : clientId,
      initialNote: '由商机「${financeText(widget.row['name'])}」转入',
    );
    if (result?.ok == true && mounted) {
      Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final stage = _stageOf(financeText(widget.row['stage'], fallback: 'lead'));
    final client = financeMap(widget.row['client']);
    final canAdvance =
        stage.key != 'won' && stage.key != 'lost' &&
        _stages.indexWhere((item) => item.key == stage.key) < _stages.length - 1;
    return FinanceDialogShell(
      title: financeText(widget.row['name'], fallback: '商机详情'),
      subtitle:
          '${financeText(client['name'], fallback: '未关联客户')} · '
          '${stage.label} · ${formatMoney(financeNum(widget.row['amount']))}',
      width: 760,
      footer: Row(
        children: [
          OutlinedButton(
            onPressed: _delete,
            style: OutlinedButton.styleFrom(foregroundColor: AppColors.danger),
            child: const Text('删除'),
          ),
          const SizedBox(width: 8),
          OutlinedButton(
            onPressed: _edit,
            child: const Text('编辑'),
          ),
          const Spacer(),
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('关闭'),
          ),
          const SizedBox(width: 8),
          if (stage.key == 'won')
            FilledButton.icon(
              onPressed: _toSale,
              icon: const Icon(Icons.add_shopping_cart_outlined, size: 16),
              label: const Text('转销售单'),
            )
          else if (canAdvance)
            FilledButton.icon(
              onPressed: _advance,
              icon: const Icon(Icons.arrow_forward_rounded, size: 16),
              label: const Text('推进阶段'),
            ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: FinanceFieldTile(
                  label: '阶段',
                  value: stage.label,
                  valueColor: stage.color,
                ),
              ),
              const SizedBox(width: 7),
              Expanded(
                child: FinanceFieldTile(
                  label: '概率',
                  value: '${financeInt(widget.row['probability'])}%',
                ),
              ),
              const SizedBox(width: 7),
              Expanded(
                child: FinanceFieldTile(
                  label: '预计成交',
                  value: financeDay(widget.row['expectedDate']),
                ),
              ),
              const SizedBox(width: 7),
              Expanded(
                child: FinanceFieldTile(
                  label: '负责人',
                  value: financeText(widget.row['owner'], fallback: '未指派'),
                ),
              ),
            ],
          ),
          if (financeText(widget.row['note'], fallback: '').isNotEmpty) ...[
            const SizedBox(height: 7),
            FinanceFieldTile(
              label: '备注',
              value: financeText(widget.row['note']),
              wide: true,
            ),
          ],
          const SizedBox(height: 12),
          const Text(
            '跟进时间轴',
            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 6),
          Container(
            constraints: const BoxConstraints(maxHeight: 210),
            decoration: BoxDecoration(
              color: AppColors.surfaceAlt,
              borderRadius: BorderRadius.circular(7),
            ),
            child: _loading
                ? const SizedBox(
                    height: 100,
                    child: FinanceEmpty(title: '正在加载跟进记录', loading: true),
                  )
                : _notes.isEmpty
                ? const SizedBox(
                    height: 90,
                    child: FinanceEmpty(title: '暂无跟进记录'),
                  )
                : ListView.builder(
                    shrinkWrap: true,
                    itemCount: _notes.length,
                    itemExtent: 44,
                    itemBuilder: (context, index) {
                      final note = _notes[index];
                      return Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        decoration: const BoxDecoration(
                          border: Border(
                            bottom: BorderSide(color: AppColors.borderSoft),
                          ),
                        ),
                        child: Row(
                          children: [
                            Container(
                              width: 5,
                              height: 5,
                              decoration: BoxDecoration(
                                color: financeText(note['type']) == 'stage'
                                    ? AppColors.brand
                                    : AppColors.muted,
                                shape: BoxShape.circle,
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                financeText(note['content']),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(fontSize: 10.5),
                              ),
                            ),
                            Text(
                              financeDay(note['date']),
                              style: const TextStyle(
                                fontSize: 9,
                                color: AppColors.faint,
                              ),
                            ),
                          ],
                        ),
                      );
                    },
                  ),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              SizedBox(
                width: 108,
                child: DropdownButtonFormField<String>(
                  initialValue: _type,
                  style: const TextStyle(fontSize: 11),
                  decoration: const InputDecoration(
                    labelText: '沟通方式',
                    isDense: true,
                  ),
                  items: const [
                    DropdownMenuItem(value: 'call', child: Text('电话')),
                    DropdownMenuItem(value: 'visit', child: Text('上门')),
                    DropdownMenuItem(value: 'wechat', child: Text('在线')),
                    DropdownMenuItem(value: 'email', child: Text('邮件')),
                    DropdownMenuItem(value: 'other', child: Text('其他')),
                  ],
                  onChanged: (value) {
                    if (value != null) setState(() => _type = value);
                  },
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: TextField(
                  controller: _content,
                  style: const TextStyle(fontSize: 11.5),
                  decoration: const InputDecoration(
                    hintText: '跟进内容（必填）',
                    isDense: true,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 7),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _result,
                  style: const TextStyle(fontSize: 11.5),
                  decoration: const InputDecoration(
                    hintText: '沟通结果（可选）',
                    isDense: true,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: TextField(
                  controller: _nextAction,
                  style: const TextStyle(fontSize: 11.5),
                  decoration: const InputDecoration(
                    hintText: '下一步动作（可选）',
                    isDense: true,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(
                onPressed: _saving ? null : _addNote,
                style: FilledButton.styleFrom(minimumSize: const Size(0, 34)),
                child: Text(_saving ? '保存中…' : '添加跟进'),
              ),
            ],
          ),
          if (_error != null) ...[
            const SizedBox(height: 7),
            Text(
              _error!,
              style: const TextStyle(fontSize: 10.5, color: AppColors.danger),
            ),
          ],
        ],
      ),
    );
  }
}
