import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// 正式签名：android/key.properties 存在时使用（不进版本库），否则回退 debug 签名，
// 保证没有签名文件的机器也能 `flutter build apk` 出包自测。
val keystorePropertiesFile = rootProject.file("key.properties")
val keystoreProperties = Properties().apply {
    if (keystorePropertiesFile.exists()) {
        FileInputStream(keystorePropertiesFile).use { load(it) }
    }
}
val hasReleaseKeystore = keystoreProperties.getProperty("storeFile") != null

android {
    namespace = "com.idurar.erp_mobile"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "com.idurar.erp_mobile"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        // 穿山甲融合SDK 68 版本起强制要求 minSdk >= 24（Android 7.0），
        // 低于 24 会初始化失败、广告加载不出来，这里显式覆盖 Flutter 默认值。
        minSdk = maxOf(flutter.minSdkVersion, 24)
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        // 明文 HTTP 开关：默认关闭（安全默认）。
        // 内网部署（http://192.168.x.x:8888）需显式开启：
        //   flutter build apk --release -Pcleartext=true
        // 公网上线务必保持 false，强制全站 HTTPS。
        manifestPlaceholders["usesCleartext"] =
            (project.findProperty("cleartext") as String?) ?: "false"
    }

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = rootProject.file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
            }
        }
    }

    buildTypes {
        release {
            // 有正式签名用正式签名（可直接上架/长期升级），否则用 debug 签名自测
            signingConfig = if (hasReleaseKeystore) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
            // 穿山甲 SDK 需要额外的保留规则，避免 R8 裁掉反射/回调入口
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    // 穿山甲融合 SDK（GroMore），提供开屏广告能力
    implementation("com.pangle.cn:mediation-sdk:7.8.1.4")
    // 穿山甲 SDK 内部依赖 okhttp 但未以传递依赖形式暴露，必须显式引入，
    // 否则 R8 阶段会报 Missing class okhttp3.*
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
