package expo.modules.classnow

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.classnow.imaging.ImageNormalizer
import expo.modules.classnow.ocr.OcrModelInfo
import expo.modules.classnow.ocr.PaddleOcrEngine
import expo.modules.classnow.pipeline.ImportJson
import expo.modules.classnow.pipeline.TimetableImportEngine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

class ClassNowModule : Module() {
    private val ctx: Context get() = requireNotNull(appContext.reactContext)

    // Model loading is lazy: nothing is read from assets until the first scan.
    private val importEngine: TimetableImportEngine by lazy { TimetableImportEngine(PaddleOcrEngine(ctx)) }

    override fun definition() = ModuleDefinition {
        Name("ClassNow")
        OnDestroy {
            Ocr.release()
        }
        Function("loadSchedule"){Scheduler.load(ctx)}
        Function("loadDictionary"){Scheduler.dictionary(ctx)}
        AsyncFunction("saveDictionary"){json:String->Scheduler.setDictionary(ctx,json)}
        Function("status") { Scheduler.status(ctx) }
        Function("getTheme") { Scheduler.theme(ctx) }
        AsyncFunction("setTheme") { theme: String ->
            require(theme == "dark" || theme == "light") { "Theme must be dark or light." }
            Scheduler.setTheme(ctx, theme)
        }
        AsyncFunction("saveSchedule") { json: String -> Scheduler.save(ctx, json) }
        AsyncFunction("clearSchedule") { Scheduler.clear(ctx) }
        AsyncFunction("refresh") { Scheduler.refresh(ctx) }
        AsyncFunction("setEnabled") { enabled: Boolean -> Scheduler.setEnabled(ctx, enabled) }
        AsyncFunction("snooze") { Scheduler.snooze(ctx) }

        // On-device timetable extraction. Returns the full spatial/semantic document.
        AsyncFunction("scan") { uri: String -> ImportJson.encode(importEngine.import(ctx, uri)) }

        // Targeted rescan of one region, used by the review screen.
        AsyncFunction("readCell") { uri: String, left: Double, top: Double, right: Double, bottom: Double ->
            importEngine.readCell(ctx, uri, left.toFloat(), top.toFloat(), right.toFloat(), bottom.toFloat())
        }

        // Opt-in settings (cloud reading toggle, one-time hint). Stored beside the theme.
        Function("getFlag") { key: String -> Scheduler.flag(ctx, key) }
        AsyncFunction("setFlag") { key: String, value: Boolean -> Scheduler.setFlag(ctx, key, value) }

        // The phone's private code for the website. Made once; a reset unlinks every browser.
        Function("linkCode") { LinkCode.get(ctx) }
        AsyncFunction("resetLinkCode") { LinkCode.reset(ctx) }

        // Renders one PDF page to a sharp PNG in the cache so it can be read like a photo.
        AsyncFunction("renderPdf") { uri: String, page: Int -> PdfPages.render(ctx, uri, page) }

        // Downscaled JPEG (base64) for the opt-in cloud reader. Runs only when the user asked for it.
        AsyncFunction("encodeForUpload") { uri: String, maxSide: Int, quality: Int ->
            ImageNormalizer.encodeJpegBase64(ctx, uri, maxSide.coerceIn(400, 2400), quality.coerceIn(40, 95))
        }

        Function("ocrInfo") {
            val info = OcrModelInfo.read(ctx)
            JSONObject()
                .put("engine", info.engine)
                .put("variant", info.variant)
                .put("license", info.license)
                .put("offline", true)
                .put("telemetry", false)
                .toString()
        }

        Function("openExactAlarmSettings") {
            if (Build.VERSION.SDK_INT >= 31 && !Scheduler.exact(ctx)) {
                ctx.startActivity(
                    Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${ctx.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        }
        Function("openNotificationSettings") {
            ctx.startActivity(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        }
    }
}
