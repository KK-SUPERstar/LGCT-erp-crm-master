import 'package:material_ui/material_ui.dart';

import 'app.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  // 常开语义树（持有句柄不释放）：桌面端自动化测试按控件名定位（U-01），
  // 替代脆弱的坐标点击
  WidgetsBinding.instance.ensureSemantics();
  runApp(const LgctApp());
}
