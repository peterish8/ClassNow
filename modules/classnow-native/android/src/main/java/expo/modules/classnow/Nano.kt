package expo.modules.classnow

import android.content.Context
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.ImagePart
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import expo.modules.classnow.imaging.ImageNormalizer
import kotlinx.coroutines.flow.collect
import org.json.JSONObject

/** On-device Gemini Nano helper via ML Kit GenAI Prompt API (Android AICore). */
internal object Nano {
    private const val MAX_IMAGE_SIDE = 1280

    @Volatile private var client: GenerativeModel? = null
    @Volatile private var downloading = false
    @Volatile private var downloadedBytes = 0L
    @Volatile private var totalBytes = 0L

    private fun model(): GenerativeModel =
        client ?: synchronized(this) { client ?: Generation.getClient().also { client = it } }

    suspend fun status(context: Context): String {
        val enabled = Scheduler.nano(context)
        val rawStatus = runCatching { model().checkStatus() }.getOrElse { error ->
            return statusJson("unavailable", enabled, "", error.message)
        }
        val state = when {
            downloading || rawStatus == FeatureStatus.DOWNLOADING -> "downloading"
            rawStatus == FeatureStatus.AVAILABLE -> "available"
            rawStatus == FeatureStatus.DOWNLOADABLE -> "downloadable"
            else -> "unavailable"
        }
        val modelName = if (state == "available") {
            runCatching { model().getBaseModelName() }.getOrDefault("Gemini Nano")
        } else {
            ""
        }
        return statusJson(state, enabled, modelName, null)
    }

    suspend fun download(context: Context): String {
        val m = model()
        when (m.checkStatus()) {
            FeatureStatus.AVAILABLE -> {
                Scheduler.setNano(context, true)
                return status(context)
            }
            FeatureStatus.UNAVAILABLE -> error(
                "Gemini Nano is not available on this phone. It needs Android AICore on a supported device " +
                    "(Pixel 8 or newer, Galaxy S24 or newer and similar).",
            )
            FeatureStatus.DOWNLOADING -> return status(context)
            else -> Unit
        }
        downloading = true
        downloadedBytes = 0L
        totalBytes = 0L
        try {
            m.download().collect { event ->
                when (event) {
                    is DownloadStatus.DownloadStarted -> totalBytes = event.bytesToDownload
                    is DownloadStatus.DownloadProgress -> downloadedBytes = event.totalBytesDownloaded
                    is DownloadStatus.DownloadCompleted -> {
                        downloading = false
                        if (totalBytes > 0) downloadedBytes = totalBytes
                    }
                    is DownloadStatus.DownloadFailed -> {
                        downloading = false
                        throw IllegalStateException(event.e.message ?: "Gemini Nano download failed.")
                    }
                }
            }
        } finally {
            downloading = false
        }
        if (m.checkStatus() == FeatureStatus.AVAILABLE) Scheduler.setNano(context, true)
        return status(context)
    }

    suspend fun scan(context: Context, uri: String, fallbackMonday: String): String {
        require(uri.isNotBlank()) { "Choose an image before scanning." }
        val m = model()
        check(m.checkStatus() == FeatureStatus.AVAILABLE) { "Gemini Nano is not ready on this device." }
        val bitmap = ImageNormalizer.decodeOriented(context, uri, MAX_IMAGE_SIDE)
        try {
            val prompt =
                "Extract the weekly timetable from this image as a single JSON object with no markdown or extra text:\n" +
                    "{\"week\":1,\"startDate\":\"$fallbackMonday\",\"events\":[{\"date\":\"YYYY-MM-DD\",\"start\":\"HH:MM\",\"end\":\"HH:MM\",\"subject\":\"string\",\"faculty\":\"\",\"type\":\"CLASS\"}]}\n" +
                    "Rules: type must be CLASS, VIVA, INTERVIEW, EXAM, LUNCH, BREAK, REVISION, OFF, or OTHER. " +
                    "Use 24-hour HH:MM times. For OFF or REVISION days use 00:00 to 23:59. Never invent faculty; omit empty slots."
            val request = generateContentRequest(ImagePart(bitmap), TextPart(prompt)) {
                temperature = 0.1f
                maxOutputTokens = 2048
            }
            val response = m.generateContent(request)
            val text = response.candidates.firstOrNull()?.text?.trim().orEmpty()
            check(text.isNotEmpty()) { "Gemini Nano returned an empty response." }
            return text
        } finally {
            bitmap.recycle()
        }
    }

    fun release() {
        runCatching { client?.close() }
        client = null
    }

    private fun statusJson(
        status: String,
        enabled: Boolean,
        model: String,
        error: String?,
    ): String = JSONObject()
        .put("status", status)
        .put("enabled", enabled)
        .put("model", model)
        .put("downloadedBytes", downloadedBytes)
        .put("totalBytes", totalBytes)
        .apply { if (!error.isNullOrBlank()) put("error", error) }
        .toString()
}
