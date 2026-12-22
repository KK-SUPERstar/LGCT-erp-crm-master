import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'models.dart';
import 'theme.dart';

Future<MutationResult?> showEmployeeEditorDialog(
  BuildContext context, {
  required AppController controller,
  StaffMember? member,
}) {
  return showDialog<MutationResult>(
    context: context,
    barrierDismissible: false,
    builder: (context) =>
        _EmployeeEditorDialog(controller: controller, member: member),
  );
}

class _EmployeeEditorDialog extends StatefulWidget {
  const _EmployeeEditorDialog({required this.controller, this.member});

  final AppController controller;
  final StaffMember? member;

  @override
  State<_EmployeeEditorDialog> createState() => _EmployeeEditorDialogState();
}

class _EmployeeEditorDialogState extends State<_EmployeeEditorDialog> {
  late final TextEditingController _name;
  late final TextEditingController _password;
  final ScrollController _scroll = ScrollController();

  late String _role;
  late String _permissionMode;
  late bool _enabled;
  late Set<String> _selected;
  bool _obscure = true;
  bool _saving = false;
  String? _error;

  bool get _isEdit => widget.member != null;
  bool get _isOwner => widget.member?.isOwner == true;

  static const _roles = ['business', 'finance', 'warehouse'];

  static const _grantables = [
    'dashboard',
    'customer',
    'invoice',
    'sale',
    'finance',
    'product',
    'inventory',
    'purchase',
  ];

  @override
  void initState() {
    super.initState();
    final member = widget.member;
    _name = TextEditingController(text: member?.name ?? '');
    _password = TextEditingController();
    _role = _roles.contains(member?.role) ? member!.role : 'business';
    _permissionMode = ['all', 'role', 'custom'].contains(member?.permissionMode)
        ? member!.permissionMode
        : 'role';
    _enabled = member?.enabled ?? true;
    _selected = {
      if (member != null && member.permissionMode == 'custom')
        ...member.permissions.where(
          (item) => _grantables.contains(item) || item == 'approve',
        ),
    };
    if (member != null &&
        member.permissionMode == 'custom' &&
        _selected.isEmpty) {
      _selected = {...member.modules.where(_grantables.contains)};
    }
  }

  @override
  void dispose() {
    _name.dispose();
    _password.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_saving) return;
    final name = _name.text.trim();
    if (name.isEmpty) {
      setState(() => _error = '请输入员工姓名');
      return;
    }
    if (!_isEdit) {
      final password = _password.text;
      if (password.isEmpty) {
        setState(() => _error = '请输入员工登录密码');
        return;
      }
      if (password.length < 6) {
        setState(() => _error = '密码至少 6 位');
        return;
      }
    }
    if (!_isOwner && _permissionMode == 'custom' && _selected.isEmpty) {
      setState(() => _error = '自定义权限至少选择一个模块或动作');
      return;
    }

    setState(() {
      _saving = true;
      _error = null;
    });

    final permissions = _permissionMode == 'custom'
        ? _selected.toList()
        : <String>[];
    final result = _isEdit
        ? await widget.controller.updateStaff(
            widget.member!,
            name: name,
            role: _role,
            enabled: _enabled,
            permissionMode: _permissionMode,
            permissions: permissions,
          )
        : await widget.controller.createStaff(
            name: name,
            password: _password.text,
            role: _role,
            permissionMode: _permissionMode,
            permissions: permissions,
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
    return Dialog(
      insetPadding: const EdgeInsets.symmetric(horizontal: 28, vertical: 22),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: SizedBox(
        width: 680,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _Header(
              title: _isEdit ? '编辑员工' : '新建员工',
              subtitle: _isEdit ? 'STAFF EDIT' : 'STAFF CREATE',
              onClose: _saving ? null : () => Navigator.of(context).pop(),
            ),
            Flexible(
              child: Scrollbar(
                controller: _scroll,
                thumbVisibility: true,
                child: SingleChildScrollView(
                  controller: _scroll,
                  padding: const EdgeInsets.fromLTRB(24, 20, 24, 18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (_error != null) ...[
                        _ErrorStrip(message: _error!),
                        const SizedBox(height: 14),
                      ],
                      _FieldLabel('员工姓名', isRequired: true),
                      TextField(
                        controller: _name,
                        autofocus: true,
                        enabled: !_saving,
                        decoration: const InputDecoration(
                          hintText: '请输入员工姓名，姓名将作为员工登录别名',
                        ),
                      ),
                      if (!_isEdit) ...[
                        const SizedBox(height: 14),
                        _FieldLabel('登录密码', isRequired: true),
                        TextField(
                          controller: _password,
                          enabled: !_saving,
                          obscureText: _obscure,
                          onSubmitted: (_) => _submit(),
                          decoration: InputDecoration(
                            hintText: '至少 6 位，创建后可由管理员重置',
                            suffixIcon: IconButton(
                              tooltip: _obscure ? '显示密码' : '隐藏密码',
                              onPressed: () =>
                                  setState(() => _obscure = !_obscure),
                              icon: Icon(
                                _obscure
                                    ? Icons.visibility_outlined
                                    : Icons.visibility_off_outlined,
                                size: 18,
                                color: AppColors.muted,
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(height: 8),
                        const _InlineNote(
                          icon: Icons.alternate_email_rounded,
                          text: '登录邮箱由系统自动生成，创建完成后可在员工详情中查看。',
                        ),
                      ],
                      if (_isEdit && widget.member!.email.isNotEmpty) ...[
                        const SizedBox(height: 8),
                        _InlineNote(
                          icon: Icons.alternate_email_rounded,
                          text: '当前登录邮箱：${widget.member!.email}',
                        ),
                      ],
                      const SizedBox(height: 22),
                      if (_isOwner)
                        const _OwnerNotice()
                      else ...[
                        const _SectionLabel('角色'),
                        const SizedBox(height: 9),
                        Row(
                          children: [
                            for (var i = 0; i < _roles.length; i++) ...[
                              if (i > 0) const SizedBox(width: 10),
                              Expanded(
                                child: _RoleTile(
                                  role: _roles[i],
                                  selected: _role == _roles[i],
                                  enabled: !_saving,
                                  onTap: () =>
                                      setState(() => _role = _roles[i]),
                                ),
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 20),
                        const _SectionLabel('权限模式'),
                        const SizedBox(height: 9),
                        Row(
                          children: [
                            for (var i = 0; i < 3; i++) ...[
                              if (i > 0) const SizedBox(width: 10),
                              Expanded(
                                child: _ModeTile(
                                  value: switch (i) {
                                    0 => 'role',
                                    1 => 'all',
                                    _ => 'custom',
                                  },
                                  selected:
                                      _permissionMode ==
                                      switch (i) {
                                        0 => 'role',
                                        1 => 'all',
                                        _ => 'custom',
                                      },
                                  enabled: !_saving,
                                  onTap: (value) => setState(() {
                                    _permissionMode = value;
                                    if (value == 'custom' &&
                                        _selected.isEmpty) {
                                      _selected = {
                                        ...(staffRoleDefaults[_role] ??
                                            const []),
                                      };
                                    }
                                  }),
                                ),
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 20),
                        if (_isEdit) ...[
                          const _SectionLabel('账号状态'),
                          const SizedBox(height: 9),
                          Row(
                            children: [
                              _StatusChoice(
                                label: '启用',
                                hint: '允许登录并访问已授权模块',
                                selected: _enabled,
                                color: AppColors.success,
                                onTap: _saving
                                    ? null
                                    : () => setState(() => _enabled = true),
                              ),
                              const SizedBox(width: 10),
                              _StatusChoice(
                                label: '停用',
                                hint: '立即阻断登录与现有会话',
                                selected: !_enabled,
                                color: AppColors.danger,
                                onTap: _saving
                                    ? null
                                    : () => setState(() => _enabled = false),
                              ),
                            ],
                          ),
                          const SizedBox(height: 20),
                        ],
                        _PermissionPanel(
                          mode: _permissionMode,
                          role: _role,
                          selected: _selected,
                          enabled: !_saving,
                          onToggle: (module, checked) {
                            setState(() {
                              if (checked) {
                                _selected.add(module);
                              } else {
                                _selected.remove(module);
                              }
                            });
                          },
                        ),
                        if (!_isEdit) ...[
                          const SizedBox(height: 10),
                          const _InlineNote(
                            icon: Icons.info_outline_rounded,
                            text: '新账号创建后默认启用，可在员工档案中停用。',
                          ),
                        ],
                      ],
                    ],
                  ),
                ),
              ),
            ),
            _Footer(
              saving: _saving,
              isEdit: _isEdit,
              onCancel: () => Navigator.of(context).pop(),
              onSubmit: _submit,
            ),
          ],
        ),
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({
    required this.title,
    required this.subtitle,
    required this.onClose,
  });

  final String title;
  final String subtitle;
  final VoidCallback? onClose;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 18, 14, 15),
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              color: AppColors.brandSoft,
              borderRadius: BorderRadius.circular(8),
            ),
            child: const Icon(
              Icons.badge_outlined,
              size: 19,
              color: AppColors.brand,
            ),
          ),
          const SizedBox(width: 11),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  subtitle,
                  style: const TextStyle(
                    fontSize: 10,
                    letterSpacing: 1.2,
                    color: AppColors.faint,
                  ),
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: '关闭',
            onPressed: onClose,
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
}

class _Footer extends StatelessWidget {
  const _Footer({
    required this.saving,
    required this.isEdit,
    required this.onCancel,
    required this.onSubmit,
  });

  final bool saving;
  final bool isEdit;
  final VoidCallback onCancel;
  final VoidCallback onSubmit;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 12, 20, 14),
      decoration: const BoxDecoration(
        color: AppColors.surfaceAlt,
        border: Border(top: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              saving ? '正在同步员工账号…' : '账号与权限会写入 ERP 数据库，密码不会显示在名录中',
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ),
          OutlinedButton(
            onPressed: saving ? null : onCancel,
            child: const Text('取消'),
          ),
          const SizedBox(width: 10),
          FilledButton.icon(
            onPressed: saving ? null : onSubmit,
            icon: saving
                ? const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Icon(Icons.check_rounded, size: 17),
            label: Text(isEdit ? '保存修改' : '创建员工'),
          ),
        ],
      ),
    );
  }
}

class _FieldLabel extends StatelessWidget {
  const _FieldLabel(this.text, {this.isRequired = false});

  final String text;
  final bool isRequired;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        children: [
          Text(
            text,
            style: const TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w600,
              color: AppColors.ink2,
            ),
          ),
          if (isRequired)
            const Text(
              ' *',
              style: TextStyle(fontSize: 11, color: AppColors.danger),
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
        fontSize: 11,
        fontWeight: FontWeight.w600,
        color: AppColors.ink2,
      ),
    );
  }
}

class _RoleTile extends StatelessWidget {
  const _RoleTile({
    required this.role,
    required this.selected,
    required this.enabled,
    required this.onTap,
  });

  final String role;
  final bool selected;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final modules = staffRoleDefaults[role] ?? const <String>[];
    final color = switch (role) {
      'finance' => const Color(0xFF0F766E),
      'warehouse' => const Color(0xFFB45309),
      _ => const Color(0xFF6D3FC0),
    };
    return Material(
      color: selected ? AppColors.brandSoft : AppColors.surface,
      borderRadius: BorderRadius.circular(8),
      child: InkWell(
        onTap: enabled ? onTap : null,
        borderRadius: BorderRadius.circular(8),
        child: Container(
          height: 62,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(8),
            border: Border.all(
              color: selected ? AppColors.brand : AppColors.border,
              width: selected ? 1.4 : 1,
            ),
          ),
          child: Row(
            children: [
              Container(
                width: 28,
                height: 28,
                decoration: BoxDecoration(
                  color: selected ? Colors.white : AppColors.surfaceAlt,
                  borderRadius: BorderRadius.circular(7),
                ),
                child: Icon(
                  role == 'finance'
                      ? Icons.account_balance_wallet_outlined
                      : role == 'warehouse'
                      ? Icons.warehouse_outlined
                      : Icons.handshake_outlined,
                  size: 15,
                  color: selected ? AppColors.brand : color,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      staffRoleLabel(role),
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: selected ? AppColors.brandDark : AppColors.ink,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${modules.length} 个默认模块',
                      style: const TextStyle(
                        fontSize: 9.5,
                        color: AppColors.faint,
                      ),
                    ),
                  ],
                ),
              ),
              if (selected)
                const Icon(
                  Icons.check_circle_rounded,
                  size: 15,
                  color: AppColors.brand,
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ModeTile extends StatelessWidget {
  const _ModeTile({
    required this.value,
    required this.selected,
    required this.enabled,
    required this.onTap,
  });

  final String value;
  final bool selected;
  final bool enabled;
  final ValueChanged<String> onTap;

  @override
  Widget build(BuildContext context) {
    final (title, hint, icon) = switch (value) {
      'all' => ('全部模块', '全部业务模块可用', Icons.dashboard_customize_outlined),
      'custom' => ('自定义模块', '逐项指定访问范围', Icons.tune_rounded),
      _ => ('按角色默认', '跟随角色默认分配', Icons.auto_awesome_outlined),
    };
    return Material(
      color: selected ? AppColors.brandSoft : AppColors.surfaceAlt,
      borderRadius: BorderRadius.circular(8),
      child: InkWell(
        onTap: enabled ? () => onTap(value) : null,
        borderRadius: BorderRadius.circular(8),
        child: Container(
          height: 54,
          padding: const EdgeInsets.symmetric(horizontal: 11),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(8),
            border: Border.all(
              color: selected ? AppColors.brand : AppColors.border,
              width: selected ? 1.4 : 1,
            ),
          ),
          child: Row(
            children: [
              Icon(
                icon,
                size: 15,
                color: selected ? AppColors.brand : AppColors.muted,
              ),
              const SizedBox(width: 7),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w600,
                        color: selected ? AppColors.brandDark : AppColors.ink,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      hint,
                      style: const TextStyle(
                        fontSize: 9,
                        color: AppColors.faint,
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
  }
}

class _PermissionPanel extends StatelessWidget {
  const _PermissionPanel({
    required this.mode,
    required this.role,
    required this.selected,
    required this.enabled,
    required this.onToggle,
  });

  final String mode;
  final String role;
  final Set<String> selected;
  final bool enabled;
  final void Function(String module, bool checked) onToggle;

  @override
  Widget build(BuildContext context) {
    if (mode == 'role') {
      final modules = staffRoleDefaults[role] ?? const <String>[];
      return _Panel(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              '${staffRoleLabel(role)}默认拥有以下模块',
              style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                for (final module in modules)
                  _PermissionTag(label: staffModuleLabel(module)),
              ],
            ),
            const SizedBox(height: 8),
            const Text(
              '角色调整后会按新的角色默认权限重新计算。',
              style: TextStyle(fontSize: 9.5, color: AppColors.faint),
            ),
            const SizedBox(height: 4),
            const Text(
              '销售开单需销售+客户模块，商品目录自动只读；采购开单需采购+商品模块。商品维护仍需单独授权。',
              style: TextStyle(fontSize: 9.5, color: AppColors.faint),
            ),
          ],
        ),
      );
    }
    if (mode == 'all') {
      return const _Panel(
        child: Row(
          children: [
            Icon(
              Icons.check_circle_rounded,
              size: 16,
              color: AppColors.success,
            ),
            SizedBox(width: 8),
            Expanded(
              child: Text(
                '可访问全部业务模块：概览、客户、发票、销售、财务、商品、库存、采购。系统设置与员工管理始终仅管理员可用。',
                style: TextStyle(
                  fontSize: 10.5,
                  height: 1.45,
                  color: AppColors.muted,
                ),
              ),
            ),
          ],
        ),
      );
    }
    return _Panel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            '模块权限',
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w600,
              color: AppColors.ink2,
            ),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final module in [
                'dashboard',
                'customer',
                'invoice',
                'sale',
                'finance',
                'product',
                'inventory',
                'purchase',
              ])
                _PermissionCheck(
                  label: staffModuleLabel(module),
                  checked: selected.contains(module),
                  enabled: enabled,
                  onChanged: (value) => onToggle(module, value),
                ),
            ],
          ),
          const SizedBox(height: 12),
          const Text(
            '动作权限',
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w600,
              color: AppColors.ink2,
            ),
          ),
          const SizedBox(height: 8),
          _PermissionCheck(
            label: '单据审核',
            hint: '销售改价、采购审核等',
            checked: selected.contains('approve'),
            enabled: enabled,
            onChanged: (value) => onToggle('approve', value),
          ),
          const SizedBox(height: 8),
          const Text(
            '销售开单需销售+客户模块，商品目录自动只读；采购开单需采购+商品模块。商品维护仍需单独授权。',
            style: TextStyle(
              fontSize: 9.5,
              height: 1.45,
              color: AppColors.faint,
            ),
          ),
        ],
      ),
    );
  }
}

class _Panel extends StatelessWidget {
  const _Panel({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: child,
    );
  }
}

class _PermissionCheck extends StatelessWidget {
  const _PermissionCheck({
    required this.label,
    required this.checked,
    required this.enabled,
    required this.onChanged,
    this.hint,
  });

  final String label;
  final String? hint;
  final bool checked;
  final bool enabled;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 286,
      child: Material(
        color: checked ? AppColors.brandSoft : AppColors.surface,
        borderRadius: BorderRadius.circular(6),
        child: InkWell(
          onTap: enabled ? () => onChanged(!checked) : null,
          borderRadius: BorderRadius.circular(6),
          child: Container(
            height: 42,
            padding: const EdgeInsets.symmetric(horizontal: 7),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(6),
              border: Border.all(
                color: checked ? AppColors.brand : AppColors.border,
              ),
            ),
            child: Row(
              children: [
                Checkbox(
                  value: checked,
                  onChanged: enabled
                      ? (value) => onChanged(value ?? false)
                      : null,
                  materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                const SizedBox(width: 3),
                Expanded(
                  child: Text(
                    label,
                    style: const TextStyle(fontSize: 11, color: AppColors.ink2),
                  ),
                ),
                if (hint != null)
                  Text(
                    hint!,
                    style: const TextStyle(
                      fontSize: 8.5,
                      color: AppColors.faint,
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _PermissionTag extends StatelessWidget {
  const _PermissionTag({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(5),
        border: Border.all(color: AppColors.border),
      ),
      child: Text(
        label,
        style: const TextStyle(fontSize: 10, color: AppColors.ink2),
      ),
    );
  }
}

class _StatusChoice extends StatelessWidget {
  const _StatusChoice({
    required this.label,
    required this.hint,
    required this.selected,
    required this.color,
    required this.onTap,
  });

  final String label;
  final String hint;
  final bool selected;
  final Color color;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Material(
        color: selected ? color.withValues(alpha: 0.08) : AppColors.surface,
        borderRadius: BorderRadius.circular(7),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(7),
          child: Container(
            height: 48,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(7),
              border: Border.all(color: selected ? color : AppColors.border),
            ),
            child: Row(
              children: [
                Icon(
                  selected
                      ? Icons.radio_button_checked_rounded
                      : Icons.radio_button_unchecked_rounded,
                  size: 16,
                  color: selected ? color : AppColors.faint,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        label,
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: selected ? color : AppColors.ink,
                        ),
                      ),
                      Text(
                        hint,
                        style: const TextStyle(
                          fontSize: 9,
                          color: AppColors.faint,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _OwnerNotice extends StatelessWidget {
  const _OwnerNotice();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(
        color: AppColors.brandSoft,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFC9DBFA)),
      ),
      child: const Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.shield_outlined, size: 18, color: AppColors.brand),
          SizedBox(width: 9),
          Expanded(
            child: Text(
              '管理员账号仅允许修改姓名。角色、账号状态与模块权限由系统管理员身份固定，不能在这里停用或删除。',
              style: TextStyle(
                fontSize: 11,
                height: 1.5,
                color: AppColors.brandDark,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _InlineNote extends StatelessWidget {
  const _InlineNote({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 13, color: AppColors.faint),
        const SizedBox(width: 6),
        Expanded(
          child: Text(
            text,
            style: const TextStyle(
              fontSize: 9.5,
              height: 1.4,
              color: AppColors.faint,
            ),
          ),
        ),
      ],
    );
  }
}

class _ErrorStrip extends StatelessWidget {
  const _ErrorStrip({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: AppColors.dangerSoft,
        borderRadius: BorderRadius.circular(7),
        border: Border.all(color: const Color(0xFFF6CACA)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(
            Icons.error_outline_rounded,
            size: 17,
            color: AppColors.danger,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(
                fontSize: 12,
                color: AppColors.danger,
                height: 1.4,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
