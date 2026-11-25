import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'employee_view.dart';
import 'format.dart';
import 'finance_view.dart';
import 'overview_view.dart';
import 'product_view.dart';
import 'purchase_hub_view.dart';
import 'sales_hub_view.dart';
import 'system_settings_view.dart';
import 'theme.dart';
import 'warehouse_hub_view.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.controller});

  final AppController controller;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _activeNav = 0;

  List<int> get _allowedIndices => widget.controller.allowedNavIndices;

  void _select(int index) {
    if (!_allowedIndices.contains(index)) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: const Text('当前账号没有访问该模块的权限，请联系管理员开通'),
          behavior: SnackBarBehavior.floating,
          width: 380,
          backgroundColor: AppColors.ink,
        ),
      );
      return;
    }
    if (_activeNav == index) return;
    setState(() => _activeNav = index);
  }

  @override
  Widget build(BuildContext context) {
    final allowed = _allowedIndices;
    final activeNav = allowed.contains(_activeNav)
        ? _activeNav
        : (allowed.isEmpty ? -1 : allowed.first);
    return Scaffold(
      backgroundColor: AppColors.canvas,
      body: Row(
        children: [
          _Sidebar(
            controller: widget.controller,
            activeIndex: activeNav,
            allowedIndices: allowed,
            onSelect: _select,
          ),
          Expanded(
            child: Column(
              children: [
                _TopBar(controller: widget.controller, activeNav: activeNav),
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(28, 22, 28, 28),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        _PageHeading(
                          controller: widget.controller,
                          activeNav: activeNav,
                        ),
                        const SizedBox(height: 18),
                        if (widget.controller.error != null) ...[
                          _ErrorStrip(message: widget.controller.error!),
                          const SizedBox(height: 14),
                        ],
                        if (activeNav < 0)
                          Expanded(
                            child: _NoAccessView(
                              user: widget.controller.user?.name ?? '当前账号',
                            ),
                          )
                        else if (activeNav == 0)
                          Expanded(
                            child: OverviewView(
                              controller: widget.controller,
                              onNavigate: _select,
                            ),
                          )
                        else if (activeNav == 1) ...[
                          _MetricRow(controller: widget.controller),
                          const SizedBox(height: 16),
                          Expanded(
                            child: WarehouseHubView(
                              controller: widget.controller,
                            ),
                          ),
                        ] else if (activeNav == 2)
                          Expanded(
                            child: ProductView(controller: widget.controller),
                          )
                        else if (activeNav == 3)
                          Expanded(
                            child: PurchaseHubView(
                              controller: widget.controller,
                            ),
                          )
                        else if (activeNav == 4)
                          Expanded(
                            child: SalesHubView(controller: widget.controller),
                          )
                        else if (activeNav == 5)
                          Expanded(
                            child: FinanceView(controller: widget.controller),
                          )
                        else if (activeNav == 6)
                          Expanded(
                            child: EmployeeView(controller: widget.controller),
                          )
                        else
                          Expanded(
                            child: SystemSettingsView(
                              controller: widget.controller,
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _NoAccessView extends StatelessWidget {
  const _NoAccessView({required this.user});

  final String user;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 520),
        child: Container(
          padding: const EdgeInsets.fromLTRB(36, 34, 36, 36),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: AppColors.border),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 56,
                height: 56,
                decoration: BoxDecoration(
                  color: AppColors.warningSoft,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: const Icon(
                  Icons.lock_outline_rounded,
                  size: 26,
                  color: AppColors.warning,
                ),
              ),
              const SizedBox(height: 18),
              const Text(
                '当前账号还没有可访问的模块',
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w700,
                  color: AppColors.ink,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                '$user 的模块权限为空。请联系管理员在「员工管理」中分配至少一个业务模块后，再刷新数据。',
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 12.5,
                  height: 1.7,
                  color: AppColors.muted,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Sidebar extends StatelessWidget {
  const _Sidebar({
    required this.controller,
    required this.activeIndex,
    required this.allowedIndices,
    required this.onSelect,
  });

  final AppController controller;
  final int activeIndex;
  final List<int> allowedIndices;
  final ValueChanged<int> onSelect;

  static const items = [
    (Icons.grid_view_rounded, '概览', null),
    (Icons.warehouse_outlined, '仓库管理', null),
    (Icons.sell_outlined, '商品管理', null),
    (Icons.local_shipping_outlined, '采购管理', null),
    (Icons.point_of_sale_outlined, '销售管理', null),
    (Icons.account_balance_wallet_outlined, '财务管理', null),
    (Icons.manage_accounts_outlined, '员工管理', null),
    (Icons.settings_outlined, '系统设置', null),
  ];

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 232,
      color: AppColors.navy,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 22, 20, 20),
            child: Row(
              children: [
                Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(
                    color: AppColors.brand,
                    borderRadius: BorderRadius.circular(9),
                  ),
                  alignment: Alignment.center,
                  child: const Text(
                    'E',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 21,
                      fontWeight: FontWeight.w800,
                      height: 1,
                    ),
                  ),
                ),
                const SizedBox(width: 11),
                const Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'IDURAR ERP',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 1.2,
                      ),
                    ),
                    SizedBox(height: 3),
                    Text(
                      'NATIVE DESKTOP',
                      style: TextStyle(
                        color: Color(0xFF7E93AF),
                        fontSize: 9,
                        letterSpacing: 1.1,
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const Divider(color: Color(0xFF1B3455), height: 1),
          const SizedBox(height: 16),
          const Padding(
            padding: EdgeInsets.symmetric(horizontal: 22),
            child: Text(
              '工作台',
              style: TextStyle(
                color: Color(0xFF7188A5),
                fontSize: 10,
                fontWeight: FontWeight.w600,
                letterSpacing: 1.2,
              ),
            ),
          ),
          const SizedBox(height: 10),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.symmetric(horizontal: 10),
              children: [
                for (final i in allowedIndices)
                  _NavItem(
                    icon: items[i].$1,
                    label: items[i].$2,
                    active: activeIndex == i,
                    enabled: true,
                    onTap: () => onSelect(i),
                  ),
              ],
            ),
          ),
          const Divider(color: Color(0xFF1B3455), height: 1),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 14, 12, 14),
            child: Row(
              children: [
                Container(
                  width: 34,
                  height: 34,
                  decoration: BoxDecoration(
                    color: const Color(0xFF22436B),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    _initial(controller.user?.name),
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        controller.user?.name ?? '未登录',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Color(0xFFE2EBF7),
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        controller.user?.role.toUpperCase() ?? '',
                        style: const TextStyle(
                          color: Color(0xFF7E93AF),
                          fontSize: 9.5,
                          letterSpacing: 0.8,
                        ),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  tooltip: '退出登录',
                  onPressed: () => controller.logout(),
                  icon: const Icon(
                    Icons.logout_rounded,
                    size: 17,
                    color: Color(0xFF8EA3BD),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  static String _initial(String? name) {
    if (name == null || name.trim().isEmpty) return '?';
    return name.trim().substring(0, 1);
  }
}

class _NavItem extends StatefulWidget {
  const _NavItem({
    required this.icon,
    required this.label,
    required this.active,
    required this.enabled,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool active;
  final bool enabled;
  final VoidCallback onTap;

  @override
  State<_NavItem> createState() => _NavItemState();
}

class _NavItemState extends State<_NavItem> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final fg = widget.active
        ? Colors.white
        : widget.enabled
        ? const Color(0xFFA9BCD4)
        : const Color(0xFF637894);
    return MouseRegion(
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      cursor: widget.enabled
          ? SystemMouseCursors.click
          : SystemMouseCursors.basic,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Material(
          color: widget.active
              ? AppColors.brand
              : (_hover && widget.enabled
                    ? const Color(0xFF162F50)
                    : Colors.transparent),
          borderRadius: BorderRadius.circular(7),
          child: InkWell(
            onTap: widget.onTap,
            borderRadius: BorderRadius.circular(7),
            child: SizedBox(
              height: 40,
              child: Row(
                children: [
                  const SizedBox(width: 13),
                  Icon(widget.icon, size: 18, color: fg),
                  const SizedBox(width: 11),
                  Expanded(
                    child: Text(
                      widget.label,
                      style: TextStyle(
                        color: fg,
                        fontSize: 13,
                        fontWeight: widget.active
                            ? FontWeight.w600
                            : FontWeight.w500,
                      ),
                    ),
                  ),
                  if (!widget.enabled)
                    const Padding(
                      padding: EdgeInsets.only(right: 10),
                      child: Text(
                        '待接入',
                        style: TextStyle(color: Color(0xFF637894), fontSize: 9),
                      ),
                    )
                  else
                    const SizedBox(width: 10),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _TopBar extends StatelessWidget {
  const _TopBar({required this.controller, required this.activeNav});

  final AppController controller;
  final int activeNav;

  @override
  Widget build(BuildContext context) {
    final title = switch (activeNav) {
      -1 => '权限受限',
      0 => '概览',
      1 => '仓库管理',
      2 => '商品管理',
      3 => '采购管理',
      4 => '销售管理',
      5 => '财务管理',
      6 => '员工管理',
      _ => '系统设置',
    };
    return Container(
      height: 66,
      padding: const EdgeInsets.symmetric(horizontal: 28),
      decoration: const BoxDecoration(
        color: AppColors.surface,
        border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          const Text(
            '工作台',
            style: TextStyle(color: AppColors.faint, fontSize: 12),
          ),
          const Padding(
            padding: EdgeInsets.symmetric(horizontal: 8),
            child: Text(
              '/',
              style: TextStyle(color: AppColors.faint, fontSize: 12),
            ),
          ),
          Text(
            title,
            style: const TextStyle(
              color: AppColors.ink2,
              fontSize: 12,
              fontWeight: FontWeight.w600,
            ),
          ),
          const Spacer(),
          _ServerStatus(url: controller.api.baseUrl),
          const SizedBox(width: 10),
          OutlinedButton.icon(
            onPressed: controller.loading || controller.flowLoading
                ? null
                : () => controller.refresh(),
            icon: const Icon(Icons.refresh_rounded, size: 17),
            label: const Text('刷新数据'),
          ),
        ],
      ),
    );
  }
}

class _ServerStatus extends StatelessWidget {
  const _ServerStatus({required this.url});

  final String url;

  @override
  Widget build(BuildContext context) {
    final label = url.replaceFirst('/api', '').replaceFirst('http://', '');
    return Container(
      height: 30,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 6,
            height: 6,
            decoration: const BoxDecoration(
              color: AppColors.success,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 7),
          Text(
            label,
            style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
          ),
        ],
      ),
    );
  }
}

class _PageHeading extends StatelessWidget {
  const _PageHeading({required this.controller, required this.activeNav});

  final AppController controller;
  final int activeNav;

  @override
  Widget build(BuildContext context) {
    final title = switch (activeNav) {
      -1 => '权限受限',
      0 => '概览',
      1 => '仓库管理',
      2 => '商品管理',
      3 => '采购管理',
      4 => '销售管理',
      5 => '财务管理',
      6 => '员工管理',
      _ => '系统设置',
    };
    final subtitle = switch (activeNav) {
      -1 => '当前账号没有可访问的业务模块，请联系管理员分配权限。',
      0 => '销售、回款、资金、库存与待办事项一屏掌握，点击卡片可直接进入对应模块。',
      1 => '库存管理、盘点批量入出库，以及采购入库与销售出库单据。',
      2 => '维护商品档案、条码、价格与安全库存，价格变更走审核。',
      3 => '采购下单、审核与收货入库，收货后库存和应付同步生效。',
      4 => '销售开单、价格审核与出库确认，开单即扣库存，应收进入财务台账。',
      5 => '应收应付台账、应收确认与收付款登记，现金流水和利润实时汇总。',
      6 => '维护账号、角色与模块权限，停用立即阻断登录，权限按角色或逐项分配。',
      _ => '数据库备份、外部系统对接、管理员验证与账号连接信息。',
    };
    return Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: AppText.pageTitle),
              const SizedBox(height: 5),
              Text(subtitle, style: AppText.small),
            ],
          ),
        ),
        Text(
          controller.lastUpdated == null
              ? '尚未同步'
              : '更新于 ${controller.lastUpdated}',
          style: const TextStyle(fontSize: 11, color: AppColors.faint),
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
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
      decoration: BoxDecoration(
        color: AppColors.dangerSoft,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFF6CACA)),
      ),
      child: Row(
        children: [
          const Icon(
            Icons.cloud_off_rounded,
            size: 18,
            color: AppColors.danger,
          ),
          const SizedBox(width: 9),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(fontSize: 12.5, color: AppColors.danger),
            ),
          ),
        ],
      ),
    );
  }
}

class _MetricRow extends StatelessWidget {
  const _MetricRow({required this.controller});

  final AppController controller;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: _MetricCard(
            label: '商品档案',
            value: formatInt(controller.products.length),
            hint: 'SKU 总数',
            icon: Icons.inventory_2_outlined,
            color: AppColors.brand,
            soft: AppColors.brandSoft,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _MetricCard(
            label: '库存总量',
            value: formatQty(controller.totalStock),
            hint: '含锁定库存',
            icon: Icons.stacked_bar_chart_rounded,
            color: const Color(0xFF0F766E),
            soft: const Color(0xFFE8F7F4),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _MetricCard(
            label: '库存成本',
            value: formatMoney(controller.totalValue),
            hint: '按成本价估算',
            icon: Icons.account_balance_wallet_outlined,
            color: const Color(0xFF7C3AED),
            soft: const Color(0xFFF1EBFF),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _MetricCard(
            label: '低库存',
            value: formatInt(controller.lowStockCount),
            hint: '缺货或低于安全库存',
            icon: Icons.warning_amber_rounded,
            color: AppColors.warning,
            soft: AppColors.warningSoft,
          ),
        ),
      ],
    );
  }
}

class _MetricCard extends StatelessWidget {
  const _MetricCard({
    required this.label,
    required this.value,
    required this.hint,
    required this.icon,
    required this.color,
    required this.soft,
  });

  final String label;
  final String value;
  final String hint;
  final IconData icon;
  final Color color;
  final Color soft;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 96,
      padding: const EdgeInsets.fromLTRB(16, 15, 16, 13),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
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
                  style: const TextStyle(
                    fontSize: 11.5,
                    color: AppColors.muted,
                  ),
                ),
                const SizedBox(height: 6),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    value,
                    style: const TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.w700,
                      color: AppColors.ink,
                      height: 1.1,
                    ),
                  ),
                ),
                const Spacer(),
                Text(
                  hint,
                  style: const TextStyle(
                    fontSize: 10.5,
                    color: AppColors.faint,
                  ),
                ),
              ],
            ),
          ),
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: soft,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Icon(icon, size: 18, color: color),
          ),
        ],
      ),
    );
  }
}
