import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../models/models.dart';

/// 通用小组件与表单校验工具

/// 加载中
Widget loadingView() => const Center(
      child: CircularProgressIndicator(),
    );

/// 空态
Widget emptyView(String text, {IconData icon = Icons.inbox_outlined}) => Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 56, color: Colors.grey.shade400),
          const SizedBox(height: 12),
          Text(text, style: TextStyle(color: Colors.grey.shade600)),
        ],
      ),
    );

/// 分页列表底部：加载中 / 上拉加载更多 / 已加载全部
Widget pagedFooter({
  required bool loadingMore,
  required bool hasMore,
  String endedText = '已加载全部',
}) {
  return Padding(
    padding: const EdgeInsets.symmetric(vertical: 14),
    child: Center(
      child: loadingMore
          ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
          : Text(
              hasMore ? '上拉加载更多' : endedText,
              style: TextStyle(fontSize: 12, color: Colors.grey.shade500),
            ),
    ),
  );
}

/// 错误态 + 重试
Widget errorView(String message, VoidCallback onRetry) => Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.error_outline, size: 48, color: Colors.redAccent),
            const SizedBox(height: 12),
            Text(message, textAlign: TextAlign.center),
            const SizedBox(height: 16),
            FilledButton.icon(
              onPressed: onRetry,
              icon: const Icon(Icons.refresh),
              label: const Text('重试'),
            ),
          ],
        ),
      ),
    );

/// 轻提示
void toast(BuildContext context, String msg, {bool isError = false}) {
  ScaffoldMessenger.of(context)
    ..clearSnackBars()
    ..showSnackBar(SnackBar(
      content: Text(msg),
      backgroundColor: isError ? Colors.red.shade700 : Colors.blueGrey.shade800,
      behavior: SnackBarBehavior.floating,
      duration: const Duration(seconds: 3),
    ));
}

/// 通用表单校验工具
class Validators {
  /// 必填
  static String? required(String? v, String label) {
    if (v == null || v.trim().isEmpty) return '请填写$label';
    return null;
  }

  /// 非负数字（价格/库存等）
  static String? nonNegative(String? v, String label) {
    if (v == null || v.trim().isEmpty) return '请填写$label';
    final n = num.tryParse(v.trim());
    if (n == null) return '$label必须是数字';
    if (n < 0) return '$label不能为负数';
    return null;
  }

  /// 正整数（数量）
  static String? positiveInt(String? v, String label) {
    if (v == null || v.trim().isEmpty) return '请填写$label';
    final n = num.tryParse(v.trim());
    if (n == null) return '$label必须是数字';
    if (n <= 0 || n != n.roundToDouble()) return '$label必须为正整数';
    return null;
  }

  /// 服务器地址：http/https 开头
  static String? serverUrl(String? v) {
    if (v == null || v.trim().isEmpty) return '请填写服务器地址';
    final s = v.trim();
    if (!s.startsWith('http://') && !s.startsWith('https://')) {
      return '地址需以 http:// 开头（如 http://192.168.1.4:8888）';
    }
    return null;
  }
}

/// 金额显示：整数不带小数，其余保留两位（避免 ¥71.00 / ¥71.5 混用）
String money(num v) {
  final n = (v * 100).round() / 100;
  if (n == n.roundToDouble()) return n.toStringAsFixed(0);
  return n.toStringAsFixed(2);
}

/// ISO 时间字符串（服务端 UTC）→ 本地时间显示，返回 "yyyy-MM-dd"（当天不含秒）
String fmtDate(String raw) {
  if (raw.isEmpty) return '';
  final dt = DateTime.tryParse(raw);
  if (dt == null) return raw;
  final l = dt.toLocal();
  String two(int n) => n.toString().padLeft(2, '0');
  return '${l.year}-${two(l.month)}-${two(l.day)}';
}

/// ISO 时间字符串（服务端 UTC）→ 本地时间显示，返回 "yyyy-MM-dd HH:mm"
String fmtDateTime(String raw) {
  if (raw.isEmpty) return '';
  final dt = DateTime.tryParse(raw);
  if (dt == null) return raw;
  final l = dt.toLocal();
  String two(int n) => n.toString().padLeft(2, '0');
  return '${l.year}-${two(l.month)}-${two(l.day)} ${two(l.hour)}:${two(l.minute)}';
}

/// 多个候选商品 → 弹窗选择（条码模糊匹配命中多个时使用）
Future<Product?> pickProductDialog(BuildContext context, List<Product> candidates) {
  return showDialog<Product>(
    context: context,
    builder: (c) => SimpleDialog(
      title: const Text('匹配到多个商品，请选择'),
      children: candidates
          .map(
            (p) => SimpleDialogOption(
              onPressed: () => Navigator.pop(c, p),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text('${p.name}（条码 ${p.barcode} · 库存 ${p.stock}）', maxLines: 1, overflow: TextOverflow.ellipsis),
              ),
            ),
          )
          .toList(),
    ),
  );
}

/// 全屏条码扫描页：扫码成功或手动输入后，Navigator.pop 返回条码字符串。
/// 相机不可用（权限被拒/被占用）时显示中文提示 + 手动输入条码按钮兜底。
class BarcodeScannerPage extends StatelessWidget {
  const BarcodeScannerPage({super.key});

  Future<void> _manual(BuildContext context) async {
    final ctrl = TextEditingController();
    final v = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('输入条码'),
        content: TextField(controller: ctrl, autofocus: true, decoration: const InputDecoration(hintText: '商品条码')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.pop(c, ctrl.text.trim()), child: const Text('确定')),
        ],
      ),
    );
    ctrl.dispose();
    if (v != null && v.isNotEmpty && context.mounted) Navigator.pop(context, v);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('扫码录入商品')),
      body: MobileScanner(
        onDetect: (capture) {
          final barcodes = capture.barcodes;
          if (barcodes.isEmpty) return;
          final raw = barcodes.first.rawValue;
          if (raw == null || raw.isEmpty) return;
          Navigator.of(context).pop(raw);
        },
        // 相机不可用（权限被拒/设备不支持/初始化失败）→ 中文提示 + 手动输入兜底
        errorBuilder: (context, error) {
          final code = error.errorCode;
          final msg = switch (code) {
            MobileScannerErrorCode.permissionDenied =>
              '未获得相机权限：请在手机「设置 → 应用 → 进销存」中开启相机权限后，返回本页重试',
            MobileScannerErrorCode.unsupported => '当前设备不支持相机扫码，请使用手动输入条码',
            _ => '相机打开失败：请确认相机未被其他应用占用，或重启手机后重试',
          };
          return Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.no_photography_outlined, size: 56, color: Colors.grey.shade500),
                  const SizedBox(height: 16),
                  Text(
                    msg,
                    textAlign: TextAlign.center,
                    style: const TextStyle(fontSize: 15),
                  ),
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    icon: const Icon(Icons.keyboard_outlined),
                    label: const Text('手动输入条码'),
                    onPressed: () => _manual(context),
                  ),
                  const SizedBox(height: 4),
                  TextButton(onPressed: () => Navigator.pop(context), child: const Text('返回')),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}
