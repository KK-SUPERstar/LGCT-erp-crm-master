import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../core/app_state.dart';
import '../widgets/common.dart';
import 'dashboard_page.dart';
import 'inventory_page.dart';
import 'product_page.dart';
import 'sale_list_page.dart';
import 'settings_page.dart';

/// 主框架：底部导航（按账号权限动态显示 首页/产品/库存/销售/更多）
class HomePage extends StatefulWidget {
  const HomePage({super.key});

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  int _index = 0;
  DateTime? _lastBackAt;

  /// 系统返回键：
  /// - 不在首页 tab → 先回首页
  /// - 已在首页 → 2 秒内连按两次退出 App（Android 惯例，避免误触杀进程）
  void _handleBack() {
    if (_index != 0) {
      setState(() => _index = 0);
      return;
    }
    final now = DateTime.now();
    if (_lastBackAt == null || now.difference(_lastBackAt!) > const Duration(seconds: 2)) {
      _lastBackAt = now;
      toast(context, '再按一次返回键退出应用');
      return;
    }
    SystemNavigator.pop();
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AppState>().user;
    // 与网页端权限一致：dashboard/product/inventory/sale 按权限显示；更多页恒显示（设置/退出登录必需）
    final can = (String m) => user?.can(m) ?? true;
    // 财务没有 sale 模块，但收款必须能查单，所以销售列表对 finance 开放（只读）
    final canSaleTab = can('sale') || (user?.can('finance') ?? false);

    final pages = <Widget>[
      if (can('dashboard')) const DashboardPage(),
      if (can('product')) const ProductPage(),
      if (can('inventory')) const InventoryPage(),
      if (canSaleTab) const SaleListPage(),
      const SettingsPage(),
    ];
    final idx = _index >= pages.length ? pages.length - 1 : _index;

    return PopScope(
      // 拦截系统返回：交给 _handleBack 判断「回首页」还是「退出 App」
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        _handleBack();
      },
      child: Scaffold(
        body: IndexedStack(index: idx, children: pages),
        bottomNavigationBar: NavigationBar(
          selectedIndex: idx,
          onDestinationSelected: (i) => setState(() => _index = i),
          destinations: [
            if (can('dashboard'))
              const NavigationDestination(icon: Icon(Icons.dashboard_outlined), selectedIcon: Icon(Icons.dashboard), label: '首页'),
            if (can('product'))
              const NavigationDestination(icon: Icon(Icons.inventory_2_outlined), selectedIcon: Icon(Icons.inventory_2), label: '产品'),
            if (can('inventory'))
              const NavigationDestination(icon: Icon(Icons.warehouse_outlined), selectedIcon: Icon(Icons.warehouse), label: '库存'),
            if (canSaleTab)
              const NavigationDestination(icon: Icon(Icons.receipt_long_outlined), selectedIcon: Icon(Icons.receipt_long), label: '销售'),
            const NavigationDestination(icon: Icon(Icons.more_horiz), label: '更多'),
          ],
        ),
      ),
    );
  }
}
