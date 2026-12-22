/**
 * 系统设置页的数据模型。
 *
 * 从 system_settings_view.dart（2695 行巨石）抽出的纯数据类。
 * 只搬模型、不动 UI，保证行为零变化。
 */

/** 数据库引擎预设：驱动设置页的引擎下拉与默认端口/SSL */
class EnginePreset {
  final String value;
  final String label;
  final int port;
  final bool ssl;

  const EnginePreset(this.value, this.label, this.port, this.ssl);
}