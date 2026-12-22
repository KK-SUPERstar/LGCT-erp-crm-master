# LGCT ERP Android 客户端

基于 Flutter 的 ERP 移动客户端，连接 LGCT 独立 API 服务，不在手机内运行 PostgreSQL。历史改动记录覆盖登录、模块权限、业务单据及 Android 发布；实际功能以 lib/ 源码与当前测试为准。

## 开发

需要兼容 pubspec.yaml 中 Dart SDK ^3.13.7 的 Flutter SDK、Android SDK 和设备/模拟器。

```bash
cd erp_mobile
flutter pub get
flutter analyze
flutter run
```

先按 [服务安装指南](../INSTALLATION-INSTRUCTIONS.md) 启动后端，并在客户端配置设备可访问的受信任服务地址。真机的 localhost 指向手机自身；生产服务使用 HTTPS。

## 构建

```bash
flutter build apk --release
```

正式发布须按当前 Android 工程的签名配置准备证书，不提交密钥。仓库内 APK 属于历史产物，不能代替本次构建验收。

## 维护

- [2026-11-04 改动](改动说明_20261104.md)
- [2026-11-05 权限与安全改动](改动说明_20261105.md)
- [开屏广告接入](开屏广告接入说明.md)
- [API 合约](../openapi/openapi.json)

旧改动记录中的 backend/frontend 路径仅代表当时版本。
