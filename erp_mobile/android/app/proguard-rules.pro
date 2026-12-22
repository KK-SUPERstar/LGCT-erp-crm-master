# 穿山甲（GroMore）融合 SDK 混淆规则
#
# 背景：com.pangle.cn:mediation-sdk:7.8.1.4 的 POM 里没有声明任何传递依赖，
# 但 AAR 内部（com.byazt.**）引用了以下可选库，它们并不在 pangle 仓库里：
#   com.bytedance.keva.**                 字节轻量 KV 存储
#   com.bytedance.component.sdk.annotation.**  仅编译期注解
#   com.bytedance.framwork.core.sdkmonitor.**  内部监控
# 这些属于未触发路径，官方文档也要求接入方自行 dontwarn，否则 R8 直接失败。
# 真正必需的运行时依赖（okhttp）已在 app/build.gradle.kts 里显式补齐。
-dontwarn **

# 保留 SDK 对外 API 与回调接口，避免反射/回调用到被裁掉的方法名
-keep class com.bytedance.sdk.openadsdk.** { *; }
-keep interface com.bytedance.sdk.openadsdk.** { *; }
-keep class com.bytedance.msdk.** { *; }
-keep class com.byazt.** { *; }
-keep class com.pangle.** { *; }

# 广告落地页下载/安装相关
-keep class com.bytedance.sdk.openadsdk.TTAdNative$* { *; }
-dontwarn com.bytedance.sdk.openadsdk.downloadnew.**
