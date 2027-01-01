// 生成 lib/build_info.dart（commit + 构建时间 + pubspec 版本），
// 发版构建前执行：dart run tool/gen_build_info.dart
// 产物在「设置 → 服务连接 → 构建版本」展示，用于核对交付二进制与源码版本（P2-11）。
import 'dart:io';

int _runCode(String exe, List<String> args) {
  try {
    return Process.runSync(exe, args).exitCode;
  } catch (_) {
    return -1;
  }
}

String _runOut(String exe, List<String> args) {
  try {
    final result = Process.runSync(exe, args);
    return result.exitCode == 0 ? (result.stdout as String).trim() : '';
  } catch (_) {
    return '';
  }
}

void main() {
  final commit = _runOut('git', ['rev-parse', '--short', 'HEAD']);
  final dirty =
      _runCode('git', ['diff-index', '--quiet', 'HEAD', '--', '.']) == 0 ? '' : '-dirty';
  final pubspec = File('pubspec.yaml').readAsStringSync();
  final version =
      RegExp(r'^version:\s*(\S+)', multiLine: true).firstMatch(pubspec)?.group(1) ??
      '0.0.0';
  final now = DateTime.now();
  String two(int v) => v.toString().padLeft(2, '0');
  final stamp =
      '${now.year}-${two(now.month)}-${two(now.day)} ${two(now.hour)}:${two(now.minute)}';
  final ref = commit.isEmpty ? 'unknown' : '$commit$dirty';
  final label = 'v$version · $ref · 构建于 $stamp';
  File('lib/build_info.dart').writeAsStringSync(
    '// 由 tool/gen_build_info.dart 生成：发版构建前重新生成，勿手改。\n'
    "const String kBuildVersion = '$version';\n"
    "const String kBuildCommit = '$ref';\n"
    "const String kBuildTime = '$stamp';\n"
    "const String kBuildLabel = '$label';\n",
  );
  stdout.writeln('lib/build_info.dart -> $label');
}
