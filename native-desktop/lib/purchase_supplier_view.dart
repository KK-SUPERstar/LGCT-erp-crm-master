import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'theme.dart';

class PurchaseSupplierView extends StatefulWidget {
  const PurchaseSupplierView({super.key, required this.controller});

  final AppController controller;

  @override
  State<PurchaseSupplierView> createState() => _PurchaseSupplierViewState();
}

class _PurchaseSupplierViewState extends State<PurchaseSupplierView> {
  final TextEditingController _search = TextEditingController();
  List<Map<String, dynamic>> _rows = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _search.addListener(_onSearch);
    _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  void _onSearch() {
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final json = await widget.controller.api.getJson(
        'supplier/list',
        query: {'page': '1', 'items': '500'},
      );
      if (!mounted) return;
      final result = json['result'];
      setState(() {
        _rows = result is List
            ? result.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList()
            : const [];
        _loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.message;
      });
    }
  }

  List<Map<String, dynamic>> get _filtered {
    final keyword = _search.text.trim().toLowerCase();
    if (keyword.isEmpty) return _rows;
    return _rows.where((row) {
      return [
        row['code'],
        row['name'],
        row['contact'],
        row['phone'],
        row['email'],
        row['address'],
      ].map((value) => financeText(value, fallback: '')).join(' ').toLowerCase().contains(keyword);
    }).toList();
  }

  Future<void> _openEditor([Map<String, dynamic>? supplier]) async {
    final saved = await showSupplierDialog(
      context,
      controller: widget.controller,
      supplier: supplier,
    );
    if (saved == true) await _load();
  }

  Future<void> _delete(Map<String, dynamic> supplier) async {
    final name = financeText(supplier['name'], fallback: '该供应商');
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除供应商'),
        content: Text('确认删除「$name」？存在采购单据、商品或付款记录时会被服务端拒绝。'),
        actions: [
          TextButton(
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
    if (confirmed != true || !mounted) return;
    try {
      final message = await widget.controller.api.deleteJson(
        'supplier/delete/${financeText(supplier['_id'])}',
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(financeText(message['message'], fallback: '供应商已删除')),
          behavior: SnackBarBehavior.floating,
          width: 380,
        ),
      );
      await _load();
    } on ApiException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(e.message),
          behavior: SnackBarBehavior.floating,
          width: 460,
          backgroundColor: AppColors.danger,
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: '供应商管理',
          subtitle: '维护采购供应商档案与联系人，采购单、退货与商品来源共用',
          count: _filtered.length,
          actions: [
            FilledButton.icon(
              onPressed: () => _openEditor(),
              icon: const Icon(Icons.add_rounded, size: 17),
              label: const Text('新增供应商'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '供应商总数',
              value: '${_rows.length}',
              hint: '有效档案',
              tone: FinanceTone.brand,
              icon: Icons.storefront_outlined,
            ),
            FinanceMetricSpec(
              label: '本页有联系人',
              value: '${_rows.where((r) => (r['contact']?.toString().trim() ?? '').isNotEmpty).length}',
              hint: '便于询价与对账',
              tone: FinanceTone.ok,
              icon: Icons.badge_outlined,
            ),
            FinanceMetricSpec(
              label: '有电话',
              value: '${_rows.where((r) => (r['phone']?.toString().trim() ?? '').isNotEmpty).length}',
              hint: '可直接联系',
              tone: FinanceTone.warn,
              icon: Icons.phone_outlined,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  height: 48,
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  child: Row(
                    children: [
                      SizedBox(
                        width: 260,
                        height: 34,
                        child: TextField(
                          controller: _search,
                          style: const TextStyle(fontSize: 12),
                          decoration: const InputDecoration(
                            hintText: '搜索编号、名称、联系人或电话',
                            prefixIcon: Icon(Icons.search_rounded, size: 17),
                            isDense: true,
                          ),
                        ),
                      ),
                      const Spacer(),
                      if (_error != null)
                        Text(
                          _error!,
                          style: const TextStyle(fontSize: 10.5, color: AppColors.danger),
                        )
                      else
                        const Text(
                          '删除前会校验采购单、退货单、商品与报价引用',
                          style: TextStyle(fontSize: 9.5, color: AppColors.faint),
                        ),
                    ],
                  ),
                ),
                const Divider(height: 1),
                const FinanceTableHeader(
                  cells: ['编号', '名称', '联系人', '电话', '邮箱', '地址', '操作'],
                  flex: [12, 24, 13, 15, 19, 25, 9],
                ),
                const Divider(height: 1),
                Expanded(
                  child: _loading
                      ? const FinanceEmpty(title: '正在加载供应商', loading: true)
                      : _filtered.isEmpty
                      ? FinanceEmpty(
                          title: _search.text.trim().isEmpty ? '暂无供应商' : '没有匹配的供应商',
                          description: _search.text.trim().isEmpty
                              ? '点击右上角新增供应商，采购单与商品可直接引用'
                              : '换个关键词再试',
                        )
                      : ListView.builder(
                          itemExtent: 52,
                          itemCount: _filtered.length,
                          itemBuilder: (context, index) {
                            final row = _filtered[index];
                            final name = financeText(row['name']);
                            return Container(
                              padding: const EdgeInsets.symmetric(horizontal: 12),
                              decoration: const BoxDecoration(
                                border: Border(
                                  bottom: BorderSide(color: AppColors.borderSoft),
                                ),
                              ),
                              child: Row(
                                children: [
                                  Expanded(
                                    flex: 12,
                                    child: Text(
                                      financeText(row['code']),
                                      style: const TextStyle(
                                        fontSize: 10.5,
                                        color: AppColors.muted,
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 24,
                                    child: Column(
                                      mainAxisAlignment: MainAxisAlignment.center,
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          name,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            fontSize: 12,
                                            fontWeight: FontWeight.w600,
                                            color: AppColors.ink,
                                          ),
                                        ),
                                        if (financeText(row['description']).isNotEmpty)
                                          Text(
                                            financeText(row['description']),
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: const TextStyle(
                                              fontSize: 9.5,
                                              color: AppColors.faint,
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                                  _cell(row['contact'], 13),
                                  _cell(row['phone'], 15),
                                  _cell(row['email'], 19),
                                  _cell(row['address'], 25),
                                  Expanded(
                                    flex: 9,
                                    child: Row(
                                      children: [
                                        TextButton(
                                          onPressed: () => _openEditor(row),
                                          style: TextButton.styleFrom(
                                            minimumSize: const Size(0, 28),
                                            padding: const EdgeInsets.symmetric(horizontal: 4),
                                          ),
                                          child: const Text('编辑', style: TextStyle(fontSize: 10.5)),
                                        ),
                                        TextButton(
                                          onPressed: () => _delete(row),
                                          style: TextButton.styleFrom(
                                            minimumSize: const Size(0, 28),
                                            padding: const EdgeInsets.symmetric(horizontal: 4),
                                            foregroundColor: AppColors.danger,
                                          ),
                                          child: const Text('删除', style: TextStyle(fontSize: 10.5)),
                                        ),
                                      ],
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
        ),
      ],
    );
  }

  Widget _cell(dynamic value, int flex) {
    final text = value?.toString().trim() ?? '';
    return Expanded(
      flex: flex,
      child: Text(
        text.isEmpty ? '—' : text,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 10.5,
          color: text.isEmpty ? AppColors.faint : AppColors.ink2,
        ),
      ),
    );
  }
}

Future<bool?> showSupplierDialog(
  BuildContext context, {
  required AppController controller,
  Map<String, dynamic>? supplier,
}) {
  return showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _SupplierDialog(controller: controller, supplier: supplier),
  );
}

class _SupplierDialog extends StatefulWidget {
  const _SupplierDialog({required this.controller, this.supplier});

  final AppController controller;
  final Map<String, dynamic>? supplier;

  @override
  State<_SupplierDialog> createState() => _SupplierDialogState();
}

class _SupplierDialogState extends State<_SupplierDialog> {
  late final TextEditingController _name;
  late final TextEditingController _contact;
  late final TextEditingController _phone;
  late final TextEditingController _email;
  late final TextEditingController _address;
  late final TextEditingController _description;

  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final supplier = widget.supplier;
    _name = TextEditingController(text: financeText(supplier?['name'], fallback: ''));
    _contact = TextEditingController(text: financeText(supplier?['contact'], fallback: ''));
    _phone = TextEditingController(text: financeText(supplier?['phone'], fallback: ''));
    _email = TextEditingController(text: financeText(supplier?['email'], fallback: ''));
    _address = TextEditingController(text: financeText(supplier?['address'], fallback: ''));
    _description = TextEditingController(text: financeText(supplier?['description'], fallback: ''));
  }

  @override
  void dispose() {
    _name.dispose();
    _contact.dispose();
    _phone.dispose();
    _email.dispose();
    _address.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving) return;
    if (_name.text.trim().isEmpty) {
      setState(() => _error = '供应商名称不能为空');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    final body = {
      'name': _name.text.trim(),
      'contact': _contact.text.trim(),
      'phone': _phone.text.trim(),
      'email': _email.text.trim(),
      'address': _address.text.trim(),
      'description': _description.text.trim(),
    };
    try {
      final id = financeText(widget.supplier?['_id']);
      if (id.isEmpty) {
        await widget.controller.api.postJson('supplier/create', body: body);
      } else {
        await widget.controller.api.patchJson('supplier/update/$id', body: body);
      }
      await widget.controller.refresh(silent: true);
      if (!mounted) return;
      Navigator.of(context).pop(true);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(id.isEmpty ? '供应商已创建' : '供应商已更新'),
          behavior: SnackBarBehavior.floating,
          width: 360,
        ),
      );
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
    final editing = widget.supplier != null;
    return FinanceDialogShell(
      width: 560,
      title: editing ? '编辑供应商' : '新增供应商',
      subtitle: editing ? '修改档案后会同步影响采购单引用' : '创建后自动生成 GYS 编号',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(child: _field('名称 *', _name, hint: '供应商全称')),
              const SizedBox(width: 10),
              Expanded(child: _field('联系人', _contact, hint: '对接人姓名')),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(child: _field('电话', _phone, hint: '手机或座机')),
              const SizedBox(width: 10),
              Expanded(child: _field('邮箱', _email, hint: '询价与对账邮箱')),
            ],
          ),
          const SizedBox(height: 10),
          _field('地址', _address, hint: '仓库或公司地址'),
          const SizedBox(height: 10),
          _field('备注', _description, hint: '账期、开票或合作说明', maxLines: 3),
          if (_error != null) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 7),
              decoration: BoxDecoration(
                color: AppColors.dangerSoft,
                borderRadius: BorderRadius.circular(6),
              ),
              child: Text(
                _error!,
                style: const TextStyle(fontSize: 10.5, color: AppColors.danger),
              ),
            ),
          ],
        ],
      ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          TextButton(
            onPressed: _saving ? null : () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          const SizedBox(width: 8),
          FilledButton(
            onPressed: _saving ? null : _save,
            child: Text(_saving ? '保存中…' : '保存供应商'),
          ),
        ],
      ),
    );
  }

  Widget _field(
    String label,
    TextEditingController controller, {
    String hint = '',
    int maxLines = 1,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: const TextStyle(fontSize: 10, color: AppColors.muted)),
        const SizedBox(height: 4),
        TextField(
          controller: controller,
          maxLines: maxLines,
          style: const TextStyle(fontSize: 12),
          decoration: InputDecoration(
            hintText: hint,
            isDense: true,
            contentPadding: const EdgeInsets.symmetric(horizontal: 9, vertical: 9),
            border: const OutlineInputBorder(),
          ),
        ),
      ],
    );
  }
}
