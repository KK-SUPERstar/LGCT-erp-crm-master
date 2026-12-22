import 'dart:convert';
import 'dart:io';

import 'api_client.dart';

/// 桌面端不引入 file_picker 插件（当前 Windows 环境会触发插件 symlink 限制），
/// 直接调用系统 OpenFileDialog 选择单个图片文件。
Future<String?> pickWindowsImageFile() async {
  if (!Platform.isWindows) {
    throw ApiException('当前图片选择器仅支持 Windows 桌面端');
  }

  const script = r'''
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms | Out-Null
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = '选择商品图片'
$dialog.Filter = '图片文件|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp|PNG 图片|*.png|JPEG 图片|*.jpg;*.jpeg|WebP 图片|*.webp|所有文件|*.*'
$dialog.FilterIndex = 1
$dialog.Multiselect = $false
$dialog.CheckFileExists = $true
$dialog.CheckPathExists = $true
if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::Out.Write($dialog.FileName)
}
''';

  final result = await Process.run(
    'powershell.exe',
    [
      '-NoProfile',
      '-STA',
      '-WindowStyle',
      'Hidden',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      script,
    ],
    stdoutEncoding: utf8,
    stderrEncoding: utf8,
  );

  if (result.exitCode != 0) {
    final detail = result.stderr.toString().trim();
    throw ApiException(
      detail.isEmpty
          ? 'PowerShell 文件选择器退出码 ${result.exitCode}'
          : detail.length > 240
          ? detail.substring(0, 240)
          : detail,
    );
  }
  return result.stdout.toString().trim();
}
