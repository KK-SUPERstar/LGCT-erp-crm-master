import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/api_client.dart';
import '../core/app_state.dart';
import '../widgets/common.dart';

/// 角色：key 为后端 enum 值，value 为界面显示名。
/// 后端 Admin.role 的 enum 只接受 owner/finance/warehouse/business，
/// 中文名仅用于展示与下拉 label，绝不能直接提交。
const Map<String, String> _staffRoleLabels = {
  'owner': '管理员',
  'finance': '财务人员',
  'warehouse': '仓管',
  'business': '业务',
};

/// 员工管理（管理员功能）：列表 + 新增账号（中文人名）+ 设置密码 + 角色 + 启停用
class StaffPage extends StatefulWidget {
  const StaffPage({super.key});

  @override
  State<StaffPage> createState() => _StaffPageState();
}

class _StaffPageState extends State<StaffPage> {
  bool _loading = true;
  String? _error;
  List<dynamic> _list = [];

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
      final data = await ApiClient.get('admin/staff/list');
      final result = data['result'];
      setState(() {
        _list = (result is List ? result : const []).toList();
        _loading = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  /// 角色值 → 中文名（列表展示用；未知值原样显示，兼容历史数据）
  String _role(dynamic j) {
    final r = j['role'];
    final raw = r is List ? r.join(',') : r?.toString() ?? '';
    if (raw.isEmpty) return '';
    return raw.split(',').map((e) => _staffRoleLabels[e.trim()] ?? e).join('、');
  }

  Future<void> _openCreate() async {
    final done = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => const _StaffEdit()),
    );
    if (done == true) _load();
  }

  Future<void> _toggleEnabled(dynamic j) async {
    final id = j['_id']?.toString() ?? '';
    if (id.isEmpty) return;
    final nowEnabled = j['enabled'] == true;
    try {
      await ApiClient.patch('admin/staff/update/$id', {'enabled': !nowEnabled});
      toast(context, nowEnabled ? '已停用' : '已启用');
      _load();
    } on ApiException catch (e) {
      toast(context, e.message, isError: true);
    }
  }

  Future<void> _resetPassword(dynamic j) async {
    final id = j['_id']?.toString() ?? '';
    if (id.isEmpty) return;
    final ctrl = TextEditingController();
    final v = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('重置密码'),
        content: TextField(
          controller: ctrl,
          obscureText: true,
          decoration: const InputDecoration(labelText: '新密码（无要求）', border: OutlineInputBorder()),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.pop(c, ctrl.text.trim()), child: const Text('确定')),
        ],
      ),
    );
    ctrl.dispose();
    if (v == null || v.isEmpty) {
      if (v != null) toast(context, '密码不能为空', isError: true);
      return;
    }
    try {
      await ApiClient.patch('admin/staff/password/$id', {'password': v});
      toast(context, '密码已重置');
    } on ApiException catch (e) {
      toast(context, e.message, isError: true);
    }
  }

  Future<void> _remove(dynamic j) async {
    final id = j['_id']?.toString() ?? '';
    if (id.isEmpty) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('删除员工'),
        content: Text('确定删除「${j['name']}」吗？'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('取消')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            onPressed: () => Navigator.pop(c, true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ApiClient.delete('admin/staff/remove/$id');
      toast(context, '已删除');
      _load();
    } on ApiException catch (e) {
      toast(context, e.message, isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    // 权限守卫：员工管理仅管理员（owner）可用
    final appState = context.watch<AppState>();
    if (!(appState.user?.isOwner ?? false)) {
      return Scaffold(
        appBar: AppBar(title: const Text('员工管理')),
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.lock_outline, size: 48, color: Colors.grey.shade400),
              const SizedBox(height: 12),
              const Text('仅管理员账号可使用员工管理', style: TextStyle(fontSize: 15)),
              const SizedBox(height: 4),
              Text('请使用 admin 账号登录', style: TextStyle(fontSize: 13, color: Colors.grey.shade600)),
            ],
          ),
        ),
      );
    }
    return Scaffold(
      appBar: AppBar(
        title: const Text('员工管理'),
        actions: [
          IconButton(icon: const Icon(Icons.person_add_alt_1), tooltip: '新建员工账号', onPressed: _openCreate),
        ],
      ),
      body: _loading
          ? loadingView()
          : _error != null
              ? errorView(_error!, _load)
              : _list.isEmpty
                  ? emptyView('暂无员工账号')
                  : ListView.separated(
                      itemCount: _list.length,
                      separatorBuilder: (_, __) => const Divider(height: 1),
                      itemBuilder: (c, i) {
                        final j = _list[i] as Map<String, dynamic>;
                        final enabled = j['enabled'] == true;
                        return ListTile(
                          title: Row(
                            children: [
                              Text('${j['name']}', style: const TextStyle(fontWeight: FontWeight.w600)),
                              const SizedBox(width: 6),
                              if (!enabled)
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                                  decoration: BoxDecoration(color: Colors.grey.shade300, borderRadius: BorderRadius.circular(4)),
                                  child: const Text('停用', style: TextStyle(fontSize: 10)),
                                ),
                            ],
                          ),
                          subtitle: Text(
                            '${_role(j)}${j['email'] != null && j['email'].toString().isNotEmpty ? ' · ${j['email']}' : ''}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          trailing: PopupMenuButton<String>(
                            onSelected: (v) {
                              switch (v) {
                                case 'enable':
                                  _toggleEnabled(j);
                                case 'password':
                                  _resetPassword(j);
                                case 'delete':
                                  _remove(j);
                              }
                            },
                            itemBuilder: (c) => [
                              PopupMenuItem(value: 'enable', child: Text(enabled ? '停用账号' : '启用账号')),
                              const PopupMenuItem(value: 'password', child: Text('重置密码')),
                              const PopupMenuItem(value: 'delete', child: Text('删除', style: TextStyle(color: Colors.red))),
                            ],
                          ),
                        );
                      },
                    ),
    );
  }
}

/// 新建员工：姓名（汉字人名）+ 密码 + 角色（提交英文 enum 值，展示中文）
class _StaffEdit extends StatefulWidget {
  const _StaffEdit();

  @override
  State<_StaffEdit> createState() => _StaffEditState();
}

class _StaffEditState extends State<_StaffEdit> {
  final _formKey = GlobalKey<FormState>();
  final _nameCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  String? _role;
  bool _saving = false;

  @override
  void dispose() {
    _nameCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    if (_role == null) {
      toast(context, '请选择角色', isError: true);
      return;
    }
    setState(() => _saving = true);
    try {
      await ApiClient.post('admin/staff/create', {
        'name': _nameCtrl.text.trim(),
        'password': _passwordCtrl.text,
        'role': _role,
      });
      if (!mounted) return;
      toast(context, '员工账号已创建');
      Navigator.pop(context, true);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.message, isError: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('新建员工账号')),
      body: Form(
        key: _formKey,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            TextFormField(
              controller: _nameCtrl,
              decoration: const InputDecoration(labelText: '账户名（汉字人名）*', border: OutlineInputBorder()),
              validator: (v) => Validators.required(v, '账户名'),
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _passwordCtrl,
              obscureText: true,
              decoration: const InputDecoration(labelText: '密码 *', helperText: '无特殊要求', border: OutlineInputBorder()),
              validator: (v) => Validators.required(v, '密码'),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: _role,
              decoration: const InputDecoration(labelText: '角色 *', border: OutlineInputBorder()),
              // value 用后端 enum 值，child 用中文名（不可用中文名当 value，否则 enum 校验失败）
              items: _staffRoleLabels.entries
                  .where((e) => e.key != 'owner') // owner 不通过员工接口创建
                  .map((e) => DropdownMenuItem(value: e.key, child: Text(e.value)))
                  .toList(),
              onChanged: (v) => setState(() => _role = v),
              validator: (v) => v == null ? '请选择角色' : null,
            ),
            const SizedBox(height: 24),
            FilledButton(
              onPressed: _saving ? null : _save,
              style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
              child: _saving
                  ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white))
                  : const Text('创建账号'),
            ),
          ],
        ),
      ),
    );
  }
}
