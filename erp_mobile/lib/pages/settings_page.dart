import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/app_state.dart';
import '../core/draft_db.dart';
import '../core/storage.dart';
import '../widgets/common.dart';
import 'purchase_page.dart';
import 'staff_page.dart';
import 'finance_page.dart';

/// 更多：采购入库 / 财务管理 / 员工管理 / 服务器设置 / 草稿 / 退出登录
class SettingsPage extends StatefulWidget {
  const SettingsPage({super.key});

  @override
  State<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<SettingsPage> {
  int _draftCount = 0;

  @override
  void initState() {
    super.initState();
    _refreshDrafts();
  }

  Future<void> _refreshDrafts() async {
    final drafts = await DraftDb.listDrafts();
    if (mounted) setState(() => _draftCount = drafts.length);
  }

  Future<void> _editServerUrl() async {
    final ctrl = TextEditingController(text: Storage.serverUrl);
    final v = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('服务器地址'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: ctrl,
              keyboardType: TextInputType.url,
              decoration: const InputDecoration(hintText: 'http://192.168.1.4:8888', border: OutlineInputBorder()),
            ),
            const SizedBox(height: 8),
            Text('电脑的局域网 IP+端口（ipconfig 查 IPv4）；手机需连同一 WiFi',
                style: TextStyle(fontSize: 11.5, color: Colors.grey.shade600)),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.pop(c, ctrl.text.trim()), child: const Text('保存')),
        ],
      ),
    );
    ctrl.dispose();
    if (v == null) return;
    if (Validators.serverUrl(v) != null) {
      toast(context, '地址需以 http:// 开头', isError: true);
      return;
    }
    await Storage.setServerUrl(v);
    if (!mounted) return;
    toast(context, '服务器地址已保存');
    setState(() {});
  }

  Future<void> _clearDrafts() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('清除离线草稿'),
        content: const Text('确定删除全部本地草稿吗？此操作不可恢复。'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('取消')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            onPressed: () => Navigator.pop(c, true),
            child: const Text('清除'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    await DraftDb.clearDraft('sale');
    await DraftDb.clearDraft('purchase');
    _refreshDrafts();
    if (!mounted) return;
    toast(context, '草稿已清除');
  }

  Future<void> _logout() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('退出登录'),
        content: const Text('确定退出当前账号吗？'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('退出')),
        ],
      ),
    );
    if (ok != true) return;
    await context.read<AppState>().logout();
    if (!mounted) return;
    Navigator.of(context).pushNamedAndRemoveUntil('/login', (r) => false);
  }

  @override
  Widget build(BuildContext context) {
    final appState = context.watch<AppState>();
    final user = appState.user;
    return Scaffold(
      appBar: AppBar(title: const Text('更多')),
      body: ListView(
        children: [
          ListTile(
            leading: CircleAvatar(
              radius: 24,
              backgroundColor: const Color(0xFF1668DC).withValues(alpha: .1),
              child: const Icon(Icons.person, color: Color(0xFF1668DC)),
            ),
            title: Text(user?.name ?? '', style: const TextStyle(fontWeight: FontWeight.bold)),
            subtitle: Text('${user?.role ?? ''}${user?.email != null && user!.email.isNotEmpty ? ' · ${user.email}' : ''}'),
          ),
          const Divider(),
          const Padding(
            padding: EdgeInsets.fromLTRB(16, 12, 16, 4),
            child: Text('功能', style: TextStyle(fontSize: 13, color: Colors.grey)),
          ),
          // 功能区按账号权限显示（与网页端一致）
          if (user?.can('purchase') ?? true)
            ListTile(
              leading: const Icon(Icons.add_shopping_cart),
              title: const Text('采购入库'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PurchasePage())),
            ),
          if (user?.can('finance') ?? true)
            ListTile(
              leading: const Icon(Icons.payments_outlined),
              title: const Text('财务管理'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const FinancePage())),
            ),
          // 员工管理：仅管理员（owner）可见
          if (user?.isOwner ?? false)
            ListTile(
              leading: const Icon(Icons.group_outlined),
              title: const Text('员工管理'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const StaffPage())),
            ),
          const Divider(),
          const Padding(
            padding: EdgeInsets.fromLTRB(16, 12, 16, 4),
            child: Text('设置', style: TextStyle(fontSize: 13, color: Colors.grey)),
          ),
          ListTile(
            leading: const Icon(Icons.dns_outlined),
            title: const Text('服务器地址'),
            subtitle: Text(Storage.serverUrl.isEmpty ? '未设置，登录页可填' : Storage.serverUrl, maxLines: 1, overflow: TextOverflow.ellipsis),
            trailing: const Icon(Icons.chevron_right),
            onTap: _editServerUrl,
          ),
          ListTile(
            leading: const Icon(Icons.edit_note),
            title: const Text('离线草稿'),
            subtitle: Text(_draftCount == 0 ? '无未提交草稿' : '$_draftCount 条未提交草稿（提交成功后自动清除）'),
            trailing: _draftCount > 0
                ? TextButton(onPressed: _clearDrafts, child: const Text('清除', style: TextStyle(color: Colors.red)))
                : null,
          ),
          ListTile(
            leading: const Icon(Icons.logout, color: Colors.redAccent),
            title: const Text('退出登录', style: TextStyle(color: Colors.redAccent)),
            onTap: _logout,
          ),
          const Divider(),
          const Padding(
            padding: EdgeInsets.all(16),
            child: Text(
              '进销存手机版 v1.0（原生 Flutter）\n数据存储：本地 SQLite 离线草稿\n服务器需保持运行，手机与电脑同一局域网',
              style: TextStyle(fontSize: 12, color: Colors.grey),
            ),
          ),
        ],
      ),
    );
  }
}
