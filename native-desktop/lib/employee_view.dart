import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'employee_editor_dialog.dart';
import 'format.dart';
import 'models.dart';
import 'staff_detail_sheet.dart';
import 'theme.dart';

class EmployeeView extends StatefulWidget {
  const EmployeeView({super.key, required this.controller});

  final AppController controller;

  @override
  State<EmployeeView> createState() => _EmployeeViewState();
}

class _EmployeeViewState extends State<EmployeeView> {
  final TextEditingController _search = TextEditingController();
  final ScrollController _scroll = ScrollController();
  String _query = '';
  String _role = 'all';
  String _status = 'all';
  int _page = 1;
  int _size = 10;

  @override
  void initState() {
    super.initState();
    _search.addListener(_onSearch);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) widget.controller.loadStaff();
    });
  }

  void _onSearch() {
    final value = _search.text.trim();
    if (value == _query) return;
    setState(() {
      _query = value;
      _page = 1;
    });
    _scrollTop();
  }

  @override
  void dispose() {
    _search.removeListener(_onSearch);
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  List<StaffMember> get _filtered {
    final lower = _query.toLowerCase();
    return widget.controller.staff.where((member) {
      final matchQuery =
          lower.isEmpty ||
          member.name.toLowerCase().contains(lower) ||
          member.email.toLowerCase().contains(lower) ||
          member.roleLabel.toLowerCase().contains(lower);
      final matchRole = _role == 'all' || member.role == _role;
      final matchStatus = switch (_status) {
        'enabled' => member.enabled,
        'disabled' => !member.enabled,
        _ => true,
      };
      return matchQuery && matchRole && matchStatus;
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    final controller = widget.controller;
    if (!controller.canManageStaff) {
      return const _PermissionWall();
    }

    final all = controller.staff;
    final rows = _filtered;
    final totalPages = rows.isEmpty ? 1 : ((rows.length + _size - 1) ~/ _size);
    final page = _page.clamp(1, totalPages);
    if (page != _page) _page = page;
    final start = (page - 1) * _size;
    final visible = rows.skip(start).take(_size).toList();
    final enabledCount = all.where((item) => item.enabled).length;
    final disabledCount = all.length - enabledCount;
    final customCount = all
        .where((item) => item.permissionMode == 'custom')
        .length;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const _WorkspaceTag(),
            const SizedBox(width: 9),
            Text(
              all.isEmpty
                  ? '暂无员工账号'
                  : '共 ${formatInt(all.length)} 个账号，${staffRoleLabels.length - 1} 种业务角色',
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
            const Spacer(),
            const Icon(Icons.shield_outlined, size: 13, color: AppColors.faint),
            const SizedBox(width: 5),
            const Text(
              '账号与权限仅管理员可维护',
              style: TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            Expanded(
              child: _StatCard(
                label: '员工总数',
                value: formatInt(all.length),
                hint: '含管理员账号',
                icon: Icons.groups_2_outlined,
                color: AppColors.brand,
                soft: AppColors.brandSoft,
                loading: controller.staffLoading && all.isEmpty,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _StatCard(
                label: '启用中',
                value: formatInt(enabledCount),
                hint: '可登录并访问授权模块',
                icon: Icons.verified_user_outlined,
                color: AppColors.success,
                soft: AppColors.successSoft,
                loading: controller.staffLoading && all.isEmpty,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _StatCard(
                label: '已停用',
                value: formatInt(disabledCount),
                hint: '登录与会话立即阻断',
                icon: Icons.block_rounded,
                color: AppColors.warning,
                soft: AppColors.warningSoft,
                loading: controller.staffLoading && all.isEmpty,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _StatCard(
                label: '自定义权限',
                value: formatInt(customCount),
                hint: '逐项指定模块权限',
                icon: Icons.tune_rounded,
                color: const Color(0xFF6D3FC0),
                soft: const Color(0xFFF1EBFF),
                loading: controller.staffLoading && all.isEmpty,
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),
        Expanded(
          child: _CardShell(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _buildTitleBar(rows.length),
                _buildFilterBar(rows.length),
                const Divider(height: 1),
                const _StaffHeader(),
                const Divider(height: 1),
                Expanded(
                  child: _buildBody(all: all, rows: rows, visible: visible),
                ),
                const Divider(height: 1),
                _buildFooter(rows.length, page, totalPages),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildTitleBar(int filteredCount) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 12, 14, 8),
      child: Row(
        children: [
          const Text('员工名录', style: AppText.sectionTitle),
          const SizedBox(width: 9),
          _CountBadge('${formatInt(filteredCount)} 人'),
          const Spacer(),
          OutlinedButton.icon(
            onPressed: widget.controller.staffLoading
                ? null
                : () => widget.controller.loadStaff(),
            style: OutlinedButton.styleFrom(
              minimumSize: const Size(0, 32),
              padding: const EdgeInsets.symmetric(horizontal: 10),
            ),
            icon: widget.controller.staffLoading
                ? const SizedBox(
                    width: 12,
                    height: 12,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.refresh_rounded, size: 15),
            label: const Text('刷新'),
          ),
          const SizedBox(width: 8),
          FilledButton.icon(
            onPressed: () => _openEditor(null),
            style: FilledButton.styleFrom(
              minimumSize: const Size(0, 32),
              padding: const EdgeInsets.symmetric(horizontal: 11),
            ),
            icon: const Icon(Icons.add_rounded, size: 16),
            label: const Text('新建员工'),
          ),
        ],
      ),
    );
  }

  Widget _buildFilterBar(int filteredCount) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 0, 18, 9),
      child: Row(
        children: [
          SizedBox(
            width: 300,
            height: 33,
            child: TextField(
              controller: _search,
              style: const TextStyle(fontSize: 12.5),
              decoration: const InputDecoration(
                hintText: '搜索姓名、邮箱或角色',
                prefixIcon: Icon(
                  Icons.search_rounded,
                  size: 16,
                  color: AppColors.faint,
                ),
                contentPadding: EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 7,
                ),
              ),
            ),
          ),
          const SizedBox(width: 9),
          Container(
            height: 33,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(6),
              border: Border.all(color: AppColors.border),
            ),
            child: DropdownButtonHideUnderline(
              child: DropdownButton<String>(
                value: _role,
                isDense: true,
                style: const TextStyle(fontSize: 11.5, color: AppColors.ink2),
                items: const [
                  DropdownMenuItem(value: 'all', child: Text('全部角色')),
                  DropdownMenuItem(value: 'owner', child: Text('管理员')),
                  DropdownMenuItem(value: 'business', child: Text('业务员')),
                  DropdownMenuItem(value: 'finance', child: Text('财务')),
                  DropdownMenuItem(value: 'warehouse', child: Text('仓库')),
                ],
                onChanged: (value) {
                  if (value == null) return;
                  setState(() {
                    _role = value;
                    _page = 1;
                  });
                  _scrollTop();
                },
              ),
            ),
          ),
          const SizedBox(width: 9),
          _StatusChip(
            label: '全部',
            selected: _status == 'all',
            onTap: () {
              setState(() {
                _status = 'all';
                _page = 1;
              });
              _scrollTop();
            },
          ),
          const SizedBox(width: 5),
          _StatusChip(
            label: '启用',
            selected: _status == 'enabled',
            onTap: () {
              setState(() {
                _status = 'enabled';
                _page = 1;
              });
              _scrollTop();
            },
          ),
          const SizedBox(width: 5),
          _StatusChip(
            label: '停用',
            selected: _status == 'disabled',
            onTap: () {
              setState(() {
                _status = 'disabled';
                _page = 1;
              });
              _scrollTop();
            },
          ),
          const Spacer(),
          Text(
            filteredCount == 0 ? '当前没有匹配账号' : '$filteredCount 条结果',
            style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
          ),
        ],
      ),
    );
  }

  Widget _buildBody({
    required List<StaffMember> all,
    required List<StaffMember> rows,
    required List<StaffMember> visible,
  }) {
    final controller = widget.controller;
    if (controller.staffError != null && all.isEmpty) {
      return _EmptyBody(
        icon: Icons.cloud_off_rounded,
        text: controller.staffError!,
        action: OutlinedButton.icon(
          onPressed: () => controller.loadStaff(),
          icon: const Icon(Icons.refresh_rounded, size: 15),
          label: const Text('重新加载'),
        ),
      );
    }
    if (controller.staffLoading && all.isEmpty) {
      return const _EmptyBody(
        icon: Icons.manage_accounts_outlined,
        text: '正在加载员工账号…',
        loading: true,
      );
    }
    if (all.isEmpty) {
      return _EmptyBody(
        icon: Icons.group_add_outlined,
        text: '还没有员工账号，先创建第一个业务员或仓库账号。',
        action: FilledButton.icon(
          onPressed: () => _openEditor(null),
          icon: const Icon(Icons.add_rounded, size: 16),
          label: const Text('新建员工'),
        ),
      );
    }
    if (rows.isEmpty) {
      return const _EmptyBody(
        icon: Icons.search_off_rounded,
        text: '当前筛选条件下没有员工',
      );
    }
    return Scrollbar(
      controller: _scroll,
      thumbVisibility: true,
      child: ListView.builder(
        controller: _scroll,
        itemExtent: 56,
        itemCount: visible.length,
        itemBuilder: (context, index) {
          final member = visible[index];
          return _StaffRow(
            member: member,
            onOpen: () => _openDetail(member),
            onEdit: () => _openEditor(member),
          );
        },
      ),
    );
  }

  Widget _buildFooter(int count, int page, int totalPages) {
    return Container(
      height: 40,
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: Row(
        children: [
          const Text(
            '停用账号会立即阻断登录与现有会话；权限变更在下一次请求时生效。',
            style: TextStyle(fontSize: 10, color: AppColors.faint),
          ),
          const Spacer(),
          Text(
            '第 $page / $totalPages 页',
            style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
          ),
          const SizedBox(width: 10),
          _PageButton(
            icon: Icons.chevron_left_rounded,
            enabled: page > 1,
            onTap: () {
              setState(() => _page = page - 1);
              _scrollTop();
            },
          ),
          const SizedBox(width: 4),
          _PageButton(
            icon: Icons.chevron_right_rounded,
            enabled: page < totalPages,
            onTap: () {
              setState(() => _page = page + 1);
              _scrollTop();
            },
          ),
          const SizedBox(width: 9),
          Container(
            height: 28,
            padding: const EdgeInsets.symmetric(horizontal: 6),
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(5),
              border: Border.all(color: AppColors.border),
            ),
            child: DropdownButtonHideUnderline(
              child: DropdownButton<int>(
                value: _size,
                isDense: true,
                style: const TextStyle(fontSize: 10.5, color: AppColors.ink2),
                items: const [
                  DropdownMenuItem(value: 10, child: Text('10 / 页')),
                  DropdownMenuItem(value: 20, child: Text('20 / 页')),
                  DropdownMenuItem(value: 30, child: Text('30 / 页')),
                ],
                onChanged: (value) {
                  if (value == null) return;
                  setState(() {
                    _size = value;
                    _page = 1;
                  });
                  _scrollTop();
                },
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _scrollTop() {
    if (_scroll.hasClients) _scroll.jumpTo(0);
  }

  Future<void> _openEditor(StaffMember? member) async {
    final result = await showEmployeeEditorDialog(
      context,
      controller: widget.controller,
      member: member,
    );
    if (!mounted || result == null || !result.ok) return;
    if (member == null) {
      final total = widget.controller.staff.length;
      setState(() {
        _page = total <= 0 ? 1 : ((total + _size - 1) ~/ _size);
      });
    }
    _notify(result.message);
    _scrollTop();
  }

  Future<void> _openDetail(StaffMember member) async {
    final message = await showStaffDetailSheet(
      context,
      controller: widget.controller,
      member: member,
    );
    if (!mounted || message == null) return;
    _notify(message);
  }

  void _notify(String message) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        behavior: SnackBarBehavior.floating,
        width: 380,
        backgroundColor: AppColors.ink,
      ),
    );
  }
}

class _CardShell extends StatelessWidget {
  const _CardShell({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: child,
    );
  }
}

class _WorkspaceTag extends StatelessWidget {
  const _WorkspaceTag();

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 30,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: AppColors.border),
      ),
      child: const Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            Icons.manage_accounts_outlined,
            size: 15,
            color: AppColors.brand,
          ),
          SizedBox(width: 6),
          Text(
            '团队账号',
            style: TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w600,
              color: AppColors.ink2,
            ),
          ),
        ],
      ),
    );
  }
}

class _CountBadge extends StatelessWidget {
  const _CountBadge(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: AppColors.brandSoft,
        borderRadius: BorderRadius.circular(4),
      ),
      child: Text(
        text,
        style: const TextStyle(
          fontSize: 9.5,
          fontWeight: FontWeight.w600,
          color: AppColors.brand,
        ),
      ),
    );
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard({
    required this.label,
    required this.value,
    required this.hint,
    required this.icon,
    required this.color,
    required this.soft,
    required this.loading,
  });

  final String label;
  final String value;
  final String hint;
  final IconData icon;
  final Color color;
  final Color soft;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 88,
      padding: const EdgeInsets.fromLTRB(15, 13, 15, 11),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(9),
        border: Border.all(color: AppColors.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: const TextStyle(fontSize: 11, color: AppColors.muted),
                ),
                const SizedBox(height: 5),
                if (loading)
                  const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                else
                  Text(
                    value,
                    style: const TextStyle(
                      fontSize: 21,
                      height: 1.1,
                      fontWeight: FontWeight.w700,
                      color: AppColors.ink,
                    ),
                  ),
                const Spacer(),
                Text(
                  hint,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 9.5, color: AppColors.faint),
                ),
              ],
            ),
          ),
          Container(
            width: 30,
            height: 30,
            decoration: BoxDecoration(
              color: soft,
              borderRadius: BorderRadius.circular(7),
            ),
            child: Icon(icon, size: 16, color: color),
          ),
        ],
      ),
    );
  }
}

class _StaffHeader extends StatelessWidget {
  const _StaffHeader();

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 36,
      color: AppColors.surfaceAlt,
      padding: const EdgeInsets.symmetric(horizontal: 17),
      child: const Row(
        children: [
          SizedBox(width: 250, child: _HeaderText('员工')),
          SizedBox(width: 104, child: _HeaderText('角色')),
          Expanded(child: _HeaderText('权限范围')),
          SizedBox(width: 86, child: _HeaderText('状态')),
          SizedBox(width: 116, child: _HeaderText('创建时间')),
          SizedBox(width: 92, child: _HeaderText('操作', alignEnd: true)),
        ],
      ),
    );
  }
}

class _HeaderText extends StatelessWidget {
  const _HeaderText(this.text, {this.alignEnd = false});

  final String text;
  final bool alignEnd;

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: alignEnd ? Alignment.centerRight : Alignment.centerLeft,
      child: Text(
        text,
        style: const TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w600,
          color: AppColors.muted,
        ),
      ),
    );
  }
}

class _StaffRow extends StatefulWidget {
  const _StaffRow({
    required this.member,
    required this.onOpen,
    required this.onEdit,
  });

  final StaffMember member;
  final VoidCallback onOpen;
  final VoidCallback onEdit;

  @override
  State<_StaffRow> createState() => _StaffRowState();
}

class _StaffRowState extends State<_StaffRow> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final member = widget.member;
    final tone = _roleTone(member.role);
    return MouseRegion(
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      cursor: SystemMouseCursors.click,
      child: Material(
        color: _hover ? const Color(0xFFF7FAFF) : AppColors.surface,
        child: InkWell(
          onTap: widget.onOpen,
          hoverColor: Colors.transparent,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 17),
            decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
            ),
            child: Row(
              children: [
                SizedBox(
                  width: 250,
                  child: Row(
                    children: [
                      Container(
                        width: 30,
                        height: 30,
                        decoration: BoxDecoration(
                          color: tone.$2,
                          borderRadius: BorderRadius.circular(7),
                        ),
                        alignment: Alignment.center,
                        child: Text(
                          member.initials,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                            color: tone.$1,
                          ),
                        ),
                      ),
                      const SizedBox(width: 9),
                      Expanded(
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              member.name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                                color: AppColors.ink,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              member.email,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 9,
                                color: AppColors.faint,
                                fontFamily: 'Consolas',
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                SizedBox(
                  width: 104,
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 7,
                        vertical: 3,
                      ),
                      decoration: BoxDecoration(
                        color: tone.$2,
                        borderRadius: BorderRadius.circular(4),
                      ),
                      child: Text(
                        member.roleLabel,
                        style: TextStyle(
                          fontSize: 9.5,
                          fontWeight: FontWeight.w600,
                          color: tone.$1,
                        ),
                      ),
                    ),
                  ),
                ),
                Expanded(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        member.permissionSummary,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 11,
                          color: AppColors.ink2,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        member.permissionModeLabel,
                        style: const TextStyle(
                          fontSize: 9,
                          color: AppColors.faint,
                        ),
                      ),
                    ],
                  ),
                ),
                SizedBox(
                  width: 86,
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: _StatusPill(enabled: member.enabled),
                  ),
                ),
                SizedBox(
                  width: 116,
                  child: Text(
                    member.created == null ? '—' : formatDay(member.created!),
                    style: const TextStyle(
                      fontSize: 10.5,
                      color: AppColors.muted,
                    ),
                  ),
                ),
                SizedBox(
                  width: 92,
                  child: Align(
                    alignment: Alignment.centerRight,
                    child: OutlinedButton(
                      onPressed: widget.onEdit,
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 28),
                        padding: const EdgeInsets.symmetric(horizontal: 9),
                        textStyle: const TextStyle(fontSize: 10.5),
                      ),
                      child: const Text('编辑'),
                    ),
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

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.enabled});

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
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 5,
            height: 5,
            decoration: BoxDecoration(
              color: enabled ? AppColors.success : AppColors.faint,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 4),
          Text(
            enabled ? '启用' : '停用',
            style: TextStyle(
              fontSize: 9.5,
              fontWeight: FontWeight.w600,
              color: enabled ? AppColors.success : AppColors.muted,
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

class _StatusChip extends StatelessWidget {
  const _StatusChip({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: selected ? AppColors.brandSoft : AppColors.surface,
      borderRadius: BorderRadius.circular(5),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(5),
        child: Container(
          height: 27,
          padding: const EdgeInsets.symmetric(horizontal: 9),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(5),
            border: Border.all(
              color: selected ? AppColors.brand : AppColors.border,
            ),
          ),
          alignment: Alignment.center,
          child: Text(
            label,
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
              color: selected ? AppColors.brand : AppColors.muted,
            ),
          ),
        ),
      ),
    );
  }
}

class _PageButton extends StatelessWidget {
  const _PageButton({
    required this.icon,
    required this.enabled,
    required this.onTap,
  });

  final IconData icon;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: AppColors.surface,
      borderRadius: BorderRadius.circular(5),
      child: InkWell(
        onTap: enabled ? onTap : null,
        borderRadius: BorderRadius.circular(5),
        child: Container(
          width: 26,
          height: 26,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(5),
            border: Border.all(color: AppColors.border),
          ),
          child: Icon(
            icon,
            size: 16,
            color: enabled ? AppColors.ink2 : AppColors.faint,
          ),
        ),
      ),
    );
  }
}

class _EmptyBody extends StatelessWidget {
  const _EmptyBody({
    required this.icon,
    required this.text,
    this.loading = false,
    this.action,
  });

  final IconData icon;
  final String text;
  final bool loading;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(30),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (loading)
              const SizedBox(
                width: 20,
                height: 20,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            else
              Icon(icon, size: 28, color: AppColors.faint),
            const SizedBox(height: 10),
            Text(
              text,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 12, color: AppColors.muted),
            ),
            if (action != null) ...[const SizedBox(height: 12), action!],
          ],
        ),
      ),
    );
  }
}

class _PermissionWall extends StatelessWidget {
  const _PermissionWall();

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Container(
        width: 520,
        padding: const EdgeInsets.fromLTRB(28, 26, 28, 26),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(11),
          border: Border.all(color: AppColors.border),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 48,
              height: 48,
              decoration: BoxDecoration(
                color: AppColors.warningSoft,
                borderRadius: BorderRadius.circular(11),
              ),
              child: const Icon(
                Icons.lock_outline_rounded,
                size: 23,
                color: AppColors.warning,
              ),
            ),
            const SizedBox(height: 14),
            const Text(
              '员工管理仅管理员可用',
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: AppColors.ink,
              ),
            ),
            const SizedBox(height: 7),
            const Text(
              '当前账号不是 owner，无法查看员工名录、修改角色或分配模块权限。如需维护团队账号，请切换到管理员账号登录。',
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 11.5,
                height: 1.6,
                color: AppColors.muted,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
