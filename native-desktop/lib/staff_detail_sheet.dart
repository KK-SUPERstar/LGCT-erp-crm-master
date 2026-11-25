import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'employee_editor_dialog.dart';
import 'format.dart';
import 'models.dart';
import 'theme.dart';

Future<String?> showStaffDetailSheet(
  BuildContext context, {
  required AppController controller,
  required StaffMember member,
}) {
  return showGeneralDialog<String>(
    context: context,
    barrierDismissible: true,
    barrierLabel: '关闭员工档案',
    barrierColor: const Color(0x730B1B33),
    transitionDuration: const Duration(milliseconds: 180),
    pageBuilder: (context, animation, secondaryAnimation) {
      return Align(
        alignment: Alignment.centerRight,
        child: FractionallySizedBox(
          heightFactor: 1,
          child: Material(
            color: Colors.transparent,
            child: _StaffDetailSheet(controller: controller, member: member),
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

class _StaffDetailSheet extends StatefulWidget {
  const _StaffDetailSheet({required this.controller, required this.member});

  final AppController controller;
  final StaffMember member;

  @override
  State<_StaffDetailSheet> createState() => _StaffDetailSheetState();
}

class _StaffDetailSheetState extends State<_StaffDetailSheet> {
  late StaffMember _member;
  bool _busy = false;
  String? _notice;
  bool _noticeError = false;

  @override
  void initState() {
    super.initState();
    _member = widget.member;
  }

  void _pickMemberFromController() {
    for (final item in widget.controller.staff) {
      if (item.id == _member.id) {
        _member = item;
        return;
      }
    }
  }

  void _showNotice(String message, {bool error = false}) {
    if (!mounted) return;
    setState(() {
      _notice = message;
      _noticeError = error;
    });
  }

  Future<void> _edit() async {
    if (_busy) return;
    final result = await showEmployeeEditorDialog(
      context,
      controller: widget.controller,
      member: _member,
    );
    if (!mounted || result == null) return;
    if (!result.ok) {
      _showNotice(result.message, error: true);
      return;
    }
    setState(() {
      _pickMemberFromController();
    });
    _showNotice(result.message);
  }

  Future<void> _resetPassword() async {
    if (_busy) return;
    final result = await showDialog<MutationResult>(
      context: context,
      barrierDismissible: false,
      builder: (context) =>
          _ResetPasswordDialog(controller: widget.controller, member: _member),
    );
    if (!mounted || result == null) return;
    _showNotice(result.message, error: !result.ok);
  }

  Future<void> _toggleEnabled() async {
    if (_busy) return;
    final next = !_member.enabled;
    setState(() => _busy = true);
    final result = await widget.controller.setStaffEnabled(_member, next);
    if (!mounted) return;
    if (result.ok) {
      setState(() => _pickMemberFromController());
    }
    setState(() => _busy = false);
    _showNotice(result.message, error: !result.ok);
  }

  Future<void> _delete() async {
    if (_busy) return;
    final confirmed = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => _DeleteConfirmDialog(member: _member),
    );
    if (!mounted || confirmed != true) return;
    setState(() => _busy = true);
    final result = await widget.controller.removeStaff(_member);
    if (!mounted) return;
    setState(() => _busy = false);
    if (!result.ok) {
      _showNotice(result.message, error: true);
      return;
    }
    Navigator.of(context).pop(result.message);
  }

  Future<void> _copy(String text, String label) async {
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    _showNotice('$label 已复制到剪贴板');
  }

  @override
  Widget build(BuildContext context) {
    final member = _member;
    final tone = _roleTone(member.role);
    return Container(
      width: 540,
      clipBehavior: Clip.antiAlias,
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
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.fromLTRB(22, 17, 12, 14),
            decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
            ),
            child: Row(
              children: [
                Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(
                    color: AppColors.brandSoft,
                    borderRadius: BorderRadius.circular(9),
                  ),
                  child: const Icon(
                    Icons.badge_outlined,
                    size: 19,
                    color: AppColors.brand,
                  ),
                ),
                const SizedBox(width: 11),
                const Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '员工档案',
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w700,
                          color: AppColors.ink,
                        ),
                      ),
                      SizedBox(height: 3),
                      Text(
                        'STAFF PROFILE',
                        style: TextStyle(
                          fontSize: 9.5,
                          letterSpacing: 1.2,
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
                    size: 20,
                    color: AppColors.muted,
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(22, 19, 22, 22),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_notice != null) ...[
                    _Notice(message: _notice!, error: _noticeError),
                    const SizedBox(height: 15),
                  ],
                  Row(
                    children: [
                      Container(
                        width: 54,
                        height: 54,
                        decoration: BoxDecoration(
                          color: tone.$2,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        alignment: Alignment.center,
                        child: Text(
                          member.initials,
                          style: TextStyle(
                            fontSize: 22,
                            fontWeight: FontWeight.w700,
                            color: tone.$1,
                          ),
                        ),
                      ),
                      const SizedBox(width: 13),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Flexible(
                                  child: Text(
                                    member.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      fontSize: 18,
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.ink,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                _StatePill(enabled: member.enabled),
                              ],
                            ),
                            const SizedBox(height: 5),
                            Row(
                              children: [
                                _RolePill(role: member.role),
                                const SizedBox(width: 7),
                                Text(
                                  member.isOwner ? '系统管理员' : '员工账号',
                                  style: const TextStyle(
                                    fontSize: 10,
                                    color: AppColors.faint,
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 22),
                  const _SectionLabel('登录与身份'),
                  const SizedBox(height: 8),
                  _InfoCard(
                    children: [
                      _InfoRow(
                        label: '登录账号',
                        value: member.loginAccount,
                        action: IconButton(
                          tooltip: '复制登录账号',
                          onPressed: () => _copy(member.loginAccount, '登录账号'),
                          icon: const Icon(
                            Icons.content_copy_rounded,
                            size: 15,
                            color: AppColors.muted,
                          ),
                        ),
                      ),
                      _InfoRow(
                        label: '登录邮箱',
                        value: member.email,
                        mono: true,
                        action: IconButton(
                          tooltip: '复制登录邮箱',
                          onPressed: () => _copy(member.email, '登录邮箱'),
                          icon: const Icon(
                            Icons.content_copy_rounded,
                            size: 15,
                            color: AppColors.muted,
                          ),
                        ),
                      ),
                      _InfoRow(label: '角色', value: member.roleLabel),
                      _InfoRow(
                        label: '创建时间',
                        value: member.created == null
                            ? '—'
                            : formatDate(member.created!),
                      ),
                    ],
                  ),
                  const SizedBox(height: 20),
                  const _SectionLabel('权限范围'),
                  const SizedBox(height: 8),
                  _InfoCard(
                    children: [
                      _InfoRow(
                        label: '权限模式',
                        value: member.permissionModeLabel,
                      ),
                      _InfoRow(label: '权限摘要', value: member.permissionSummary),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      for (final module in member.visibleModules)
                        _ModuleChip(
                          label: staffModuleLabel(module),
                          action: module == 'approve',
                        ),
                    ],
                  ),
                  const SizedBox(height: 20),
                  const _SectionLabel('账号说明'),
                  const SizedBox(height: 8),
                  const _HintCard(),
                ],
              ),
            ),
          ),
          Container(
            padding: const EdgeInsets.fromLTRB(22, 12, 22, 16),
            decoration: const BoxDecoration(
              color: AppColors.surfaceAlt,
              border: Border(top: BorderSide(color: AppColors.borderSoft)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: _busy ? null : _edit,
                        icon: const Icon(Icons.edit_outlined, size: 16),
                        label: Text(member.isOwner ? '编辑姓名' : '编辑资料与权限'),
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 38),
                        ),
                      ),
                    ),
                    const SizedBox(width: 9),
                    OutlinedButton.icon(
                      onPressed: _busy ? null : _resetPassword,
                      icon: const Icon(Icons.key_rounded, size: 16),
                      label: const Text('重置密码'),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 38),
                      ),
                    ),
                  ],
                ),
                if (!member.isOwner) ...[
                  const SizedBox(height: 9),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: _busy ? null : _toggleEnabled,
                          icon: Icon(
                            member.enabled
                                ? Icons.pause_circle_outline_rounded
                                : Icons.play_circle_outline_rounded,
                            size: 16,
                          ),
                          label: Text(member.enabled ? '停用账号' : '启用账号'),
                          style: OutlinedButton.styleFrom(
                            minimumSize: const Size(0, 36),
                            foregroundColor: member.enabled
                                ? AppColors.warning
                                : AppColors.success,
                          ),
                        ),
                      ),
                      const SizedBox(width: 9),
                      Expanded(
                        child: TextButton.icon(
                          onPressed: _busy ? null : _delete,
                          icon: const Icon(
                            Icons.delete_outline_rounded,
                            size: 16,
                          ),
                          label: const Text('删除员工'),
                          style: TextButton.styleFrom(
                            minimumSize: const Size(0, 36),
                            foregroundColor: AppColors.danger,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

(Color, Color) _roleTone(String role) => switch (role) {
  'owner' => (AppColors.brand, AppColors.brandSoft),
  'finance' => (const Color(0xFF0F766E), const Color(0xFFE8F7F4)),
  'warehouse' => (const Color(0xFFB45309), AppColors.warningSoft),
  _ => (const Color(0xFF6D3FC0), const Color(0xFFF1EBFF)),
};

class _StatePill extends StatelessWidget {
  const _StatePill({required this.enabled});

  final bool enabled;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: enabled ? AppColors.successSoft : AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(4),
        border: Border.all(
          color: enabled ? const Color(0xFFC8EEDD) : AppColors.border,
        ),
      ),
      child: Text(
        enabled ? '启用中' : '已停用',
        style: TextStyle(
          fontSize: 9.5,
          fontWeight: FontWeight.w600,
          color: enabled ? AppColors.success : AppColors.muted,
        ),
      ),
    );
  }
}

class _RolePill extends StatelessWidget {
  const _RolePill({required this.role});

  final String role;

  @override
  Widget build(BuildContext context) {
    final tone = _roleTone(role);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: tone.$2,
        borderRadius: BorderRadius.circular(4),
      ),
      child: Text(
        staffRoleLabel(role),
        style: TextStyle(
          fontSize: 9.5,
          fontWeight: FontWeight.w600,
          color: tone.$1,
        ),
      ),
    );
  }
}

class _SectionLabel extends StatelessWidget {
  const _SectionLabel(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Container(
          width: 3,
          height: 12,
          decoration: BoxDecoration(
            color: AppColors.brand,
            borderRadius: BorderRadius.circular(2),
          ),
        ),
        const SizedBox(width: 7),
        Text(
          text,
          style: const TextStyle(
            fontSize: 11.5,
            fontWeight: FontWeight.w700,
            color: AppColors.ink2,
          ),
        ),
      ],
    );
  }
}

class _InfoCard extends StatelessWidget {
  const _InfoCard({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 6),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Column(children: children),
    );
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({
    required this.label,
    required this.value,
    this.mono = false,
    this.action,
  });

  final String label;
  final String value;
  final bool mono;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          SizedBox(
            width: 74,
            child: Text(
              label,
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ),
          Expanded(
            child: Text(
              value.isEmpty ? '—' : value,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: mono ? 10.5 : 11.5,
                height: 1.35,
                color: mono ? AppColors.muted : AppColors.ink2,
                fontFamily: mono ? 'Consolas' : null,
              ),
            ),
          ),
          if (action != null) ...[
            const SizedBox(width: 6),
            SizedBox(width: 24, height: 24, child: action),
          ],
        ],
      ),
    );
  }
}

class _ModuleChip extends StatelessWidget {
  const _ModuleChip({required this.label, this.action = false});

  final String label;
  final bool action;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
      decoration: BoxDecoration(
        color: action ? AppColors.warningSoft : AppColors.surface,
        borderRadius: BorderRadius.circular(5),
        border: Border.all(
          color: action ? const Color(0xFFF5D7B0) : AppColors.border,
        ),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 10,
          color: action ? AppColors.warning : AppColors.ink2,
        ),
      ),
    );
  }
}

class _HintCard extends StatelessWidget {
  const _HintCard();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFF7F9FC),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: const Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _HintLine(icon: Icons.login_rounded, text: '员工可使用姓名或系统生成的邮箱登录原生客户端。'),
          SizedBox(height: 7),
          _HintLine(
            icon: Icons.shield_outlined,
            text: '停用账号会立即阻断登录与现有会话；权限变更在下一次请求时生效。',
          ),
          SizedBox(height: 7),
          _HintLine(icon: Icons.key_rounded, text: '重置密码后新密码立即生效，请通过安全渠道通知员工。'),
        ],
      ),
    );
  }
}

class _HintLine extends StatelessWidget {
  const _HintLine({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 13, color: AppColors.faint),
        const SizedBox(width: 7),
        Expanded(
          child: Text(
            text,
            style: const TextStyle(
              fontSize: 10,
              height: 1.45,
              color: AppColors.muted,
            ),
          ),
        ),
      ],
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.message, required this.error});

  final String message;
  final bool error;

  @override
  Widget build(BuildContext context) {
    final color = error ? AppColors.danger : AppColors.success;
    final soft = error ? AppColors.dangerSoft : AppColors.successSoft;
    return Container(
      padding: const EdgeInsets.fromLTRB(11, 9, 11, 9),
      decoration: BoxDecoration(
        color: soft,
        borderRadius: BorderRadius.circular(7),
        border: Border.all(
          color: error ? const Color(0xFFF6CACA) : const Color(0xFFC8EEDD),
        ),
      ),
      child: Row(
        children: [
          Icon(
            error
                ? Icons.error_outline_rounded
                : Icons.check_circle_outline_rounded,
            size: 16,
            color: color,
          ),
          const SizedBox(width: 7),
          Expanded(
            child: Text(
              message,
              style: TextStyle(fontSize: 11, color: color, height: 1.4),
            ),
          ),
        ],
      ),
    );
  }
}

class _ResetPasswordDialog extends StatefulWidget {
  const _ResetPasswordDialog({required this.controller, required this.member});

  final AppController controller;
  final StaffMember member;

  @override
  State<_ResetPasswordDialog> createState() => _ResetPasswordDialogState();
}

class _ResetPasswordDialogState extends State<_ResetPasswordDialog> {
  final TextEditingController _password = TextEditingController();
  final TextEditingController _confirm = TextEditingController();
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_saving) return;
    final value = _password.text;
    if (value.length < 6) {
      setState(() => _error = '新密码至少 6 位');
      return;
    }
    if (value != _confirm.text) {
      setState(() => _error = '两次输入的密码不一致');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    final result = await widget.controller.resetStaffPassword(
      widget.member,
      value,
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
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(11)),
      child: SizedBox(
        width: 440,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Container(
              padding: const EdgeInsets.fromLTRB(22, 17, 12, 14),
              decoration: const BoxDecoration(
                border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          '重置密码',
                          style: TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w700,
                            color: AppColors.ink,
                          ),
                        ),
                        const SizedBox(height: 3),
                        Text(
                          '为 ${widget.member.name} 设置新的登录密码',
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
                    onPressed: _saving
                        ? null
                        : () => Navigator.of(context).pop(),
                    icon: const Icon(
                      Icons.close_rounded,
                      size: 19,
                      color: AppColors.muted,
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(22, 16, 22, 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_error != null) ...[
                    _Notice(message: _error!, error: true),
                    const SizedBox(height: 12),
                  ],
                  const Text(
                    '新密码',
                    style: TextStyle(
                      fontSize: 11,
                      color: AppColors.ink2,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 6),
                  TextField(
                    controller: _password,
                    autofocus: true,
                    obscureText: true,
                    enabled: !_saving,
                    decoration: const InputDecoration(hintText: '至少 6 位'),
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    '确认新密码',
                    style: TextStyle(
                      fontSize: 11,
                      color: AppColors.ink2,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 6),
                  TextField(
                    controller: _confirm,
                    obscureText: true,
                    enabled: !_saving,
                    onSubmitted: (_) => _submit(),
                    decoration: const InputDecoration(hintText: '再次输入新密码'),
                  ),
                  const SizedBox(height: 9),
                  const Text(
                    '密码重置后立即生效，现有会话不会被自动退出。',
                    style: TextStyle(fontSize: 9.5, color: AppColors.faint),
                  ),
                ],
              ),
            ),
            Container(
              padding: const EdgeInsets.fromLTRB(22, 8, 18, 14),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  OutlinedButton(
                    onPressed: _saving
                        ? null
                        : () => Navigator.of(context).pop(),
                    child: const Text('取消'),
                  ),
                  const SizedBox(width: 9),
                  FilledButton(
                    onPressed: _saving ? null : _submit,
                    child: Text(_saving ? '提交中…' : '确认重置'),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _DeleteConfirmDialog extends StatelessWidget {
  const _DeleteConfirmDialog({required this.member});

  final StaffMember member;

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('删除员工'),
      content: Text(
        '确定删除「${member.name}」吗？该账号将无法再登录，历史业务数据不会被删除。此操作不可撤销。',
        style: const TextStyle(fontSize: 12.5, height: 1.55),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(false),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: () => Navigator.of(context).pop(true),
          style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
          child: const Text('确认删除'),
        ),
      ],
    );
  }
}
