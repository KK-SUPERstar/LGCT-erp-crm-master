package com.idurar.erp_mobile

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import com.bytedance.sdk.openadsdk.AdSlot
import com.bytedance.sdk.openadsdk.CSJAdError
import com.bytedance.sdk.openadsdk.CSJSplashAd
import com.bytedance.sdk.openadsdk.TTAdConfig
import com.bytedance.sdk.openadsdk.TTAdNative
import com.bytedance.sdk.openadsdk.TTAdSdk
import com.bytedance.sdk.openadsdk.TTCustomController
import com.bytedance.sdk.openadsdk.mediation.init.IMediationPrivacyConfig
import com.bytedance.sdk.openadsdk.mediation.init.MediationPrivacyConfig
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 开屏广告页（穿山甲融合 SDK 7.8.x）。
 *
 * 流程：初始化 SDK → loadSplashAd → showSplashView → 倒计时/点击跳过 → 进 MainActivity。
 *
 * 关键约束：**任何异常、超时、拉取失败都必须放行到 MainActivity**，
 * 绝不能让广告把 App 卡在启动页。
 */
class SplashActivity : Activity() {

    companion object {
        private const val TAG = "SplashAd"

        /**
         * 穿山甲后台 →「应用管理」→ 应用详情 → 应用 ID
         */
        private const val APP_ID = "5927847"

        /** 开屏广告代码位 ID */
        private const val SPLASH_CODE_ID = "104784320"

        /** 整体兜底：超过这个时间无论 SDK 处于什么状态都进 App */
        private const val LOAD_TIMEOUT_MS = 3500L

        /** 传给 SDK 的请求超时 */
        private const val REQUEST_TIMEOUT_MS = 3000

        /** 跳过按钮倒计时秒数 */
        private const val SKIP_SECONDS = 5

        /** SDK 全局只需初始化一次 */
        @Volatile
        private var sdkInited = false
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val exited = AtomicBoolean(false)
    private val adShown = AtomicBoolean(false)
    private val countdownRunning = AtomicBoolean(false)

    private var adContainer: FrameLayout? = null
    private var skipView: TextView? = null
    private var countdown = SKIP_SECONDS

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(buildRootView())

        // 兜底跳转：避免 SDK 无响应时停在白屏
        mainHandler.postDelayed({ goMain() }, LOAD_TIMEOUT_MS)

        startLoad()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    // ---------------- UI ----------------

    private fun buildRootView(): View {
        val root = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }

        val container = FrameLayout(this)
        root.addView(
            container,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        adContainer = container

        val density = resources.displayMetrics.density
        val skip = TextView(this).apply {
            text = "跳过 $SKIP_SECONDS"
            setTextColor(Color.WHITE)
            textSize = 13f
            setBackgroundColor(0x66000000)
            val padH = (12 * density).toInt()
            val padV = (6 * density).toInt()
            setPadding(padH, padV, padH, padV)
            visibility = View.GONE
            setOnClickListener { goMain() }
        }
        val lp = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP or Gravity.END
        ).apply {
            topMargin = (48 * density).toInt()
            rightMargin = (16 * density).toInt()
        }
        root.addView(skip, lp)
        skipView = skip

        return root
    }

    // ---------------- 广告加载 ----------------

    private fun startLoad() {
        try {
            if (!sdkInited) {
                TTAdSdk.init(applicationContext, buildTTAdConfig())
                sdkInited = true
            }
            TTAdSdk.start(object : TTAdSdk.Callback {
                override fun success() {
                    loadSplashAd()
                }

                override fun fail(code: Int, msg: String?) {
                    Log.w(TAG, "SDK 初始化失败 code=$code msg=$msg")
                    goMain()
                }
            })
        } catch (t: Throwable) {
            Log.e(TAG, "SDK 初始化异常", t)
            goMain()
        }
    }

    private fun buildTTAdConfig(): TTAdConfig {
        return TTAdConfig.Builder()
            .appId(APP_ID)
            .appName("进销存")
            // 融合 SDK 必须开启，否则不会走聚合请求
            .useMediation(true)
            .debug(false)
            // 0 = 正常模式，1 = 夜间模式
            .themeStatus(0)
            .supportMultiProcess(false)
            .customController(buildCustomController())
            .build()
    }

    /**
     * 隐私合规控制。
     *
     * 注意：这里的取值必须与 App 自身的隐私政策一致。当前实现未申请
     * READ_PHONE_STATE / 定位 等权限（见 AndroidManifest 的 tools:node="remove"），
     * 所以即便这里返回 true，系统也会拒绝授权、SDK 自动降级。
     * 若将来要提升广告填充率，需要先补权限并在隐私政策中明确告知。
     */
    private fun buildCustomController(): TTCustomController {
        return object : TTCustomController() {
            override fun isCanUseLocation(): Boolean = true
            override fun isCanUsePhoneState(): Boolean = true
            override fun isCanUseWifiState(): Boolean = true
            override fun isCanUseWriteExternal(): Boolean = true
            override fun isCanUseAndroidId(): Boolean = true

            override fun getMediationPrivacyConfig(): IMediationPrivacyConfig {
                return object : MediationPrivacyConfig() {
                    // false = 不限制个性化广告；true = 开启程序化推荐
                    override fun isLimitPersonalAds(): Boolean = false
                    override fun isProgrammaticRecommend(): Boolean = true
                }
            }
        }
    }

    private fun loadSplashAd() {
        try {
            val dm = resources.displayMetrics
            val adSlot = AdSlot.Builder()
                .setCodeId(SPLASH_CODE_ID)
                .setImageAcceptedSize(dm.widthPixels, dm.heightPixels)
                .build()

            TTAdSdk.getAdManager().createAdNative(this)
                .loadSplashAd(adSlot, object : TTAdNative.CSJSplashAdListener {
                    override fun onSplashLoadSuccess(ad: CSJSplashAd?) {
                        if (ad == null) {
                            goMain()
                            return
                        }
                        showAd(ad)
                    }

                    override fun onSplashLoadFail(error: CSJAdError?) {
                        Log.w(TAG, "开屏加载失败 code=${error?.code} msg=${error?.msg}")
                        goMain()
                    }

                    override fun onSplashRenderSuccess(ad: CSJSplashAd?) {
                        // 部分版本先 render 再 load 回调，这里兜一次
                        if (ad != null) showAd(ad)
                    }

                    override fun onSplashRenderFail(ad: CSJSplashAd?, error: CSJAdError?) {
                        Log.w(TAG, "开屏渲染失败 code=${error?.code} msg=${error?.msg}")
                        goMain()
                    }
                }, REQUEST_TIMEOUT_MS)
        } catch (t: Throwable) {
            Log.e(TAG, "开屏请求异常", t)
            goMain()
        }
    }

    private fun showAd(ad: CSJSplashAd) {
        // load / render 两个回调都可能进来，只展示一次
        if (!adShown.compareAndSet(false, true)) return

        runOnUiThread {
            val container = adContainer
            if (container == null) {
                goMain()
                return@runOnUiThread
            }
            try {
                ad.setSplashAdListener(object : CSJSplashAd.SplashAdListener {
                    override fun onSplashAdShow(ad: CSJSplashAd?) {
                        startCountdown()
                    }

                    override fun onSplashAdClick(ad: CSJSplashAd?) = Unit

                    override fun onSplashAdClose(ad: CSJSplashAd?, closeType: Int) {
                        goMain()
                    }
                })
                // SDK 负责把广告 View 填进容器，不能自己 addView
                ad.showSplashView(container)
                // 兜底：万一 onSplashAdShow 没回调，按钮也要出现
                startCountdown()
            } catch (t: Throwable) {
                Log.e(TAG, "展示开屏异常", t)
                goMain()
            }
        }
    }

    private fun startCountdown() {
        if (!countdownRunning.compareAndSet(false, true)) return
        countdown = SKIP_SECONDS
        skipView?.visibility = View.VISIBLE
        tick()
    }

    private fun tick() {
        val skip = skipView ?: return
        if (countdown <= 0) {
            goMain()
            return
        }
        skip.text = "跳过 $countdown"
        countdown--
        mainHandler.postDelayed({ tick() }, 1000)
    }

    // ---------------- 退场 ----------------

    private fun goMain() {
        if (!exited.compareAndSet(false, true)) return
        runOnUiThread {
            mainHandler.removeCallbacksAndMessages(null)
            try {
                startActivity(Intent(this@SplashActivity, MainActivity::class.java))
            } catch (t: Throwable) {
                Log.e(TAG, "跳转 MainActivity 失败", t)
            }
            finish()
        }
    }
}
