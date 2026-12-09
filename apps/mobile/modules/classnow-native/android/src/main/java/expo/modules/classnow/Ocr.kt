package expo.modules.classnow

import android.content.Context
import expo.modules.classnow.imaging.ImageNormalizer
import expo.modules.classnow.layout.GridDetector
import expo.modules.classnow.layout.SpatialTextMapper
import expo.modules.classnow.ocr.OcrEngine
import expo.modules.classnow.ocr.OcrModelInfo
import expo.modules.classnow.ocr.PaddleOcrEngine
import expo.modules.classnow.ocr.OcrBounds
import expo.modules.classnow.ocr.OcrPoint
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import android.os.SystemClock

/** Owns the offline image-to-cell pipeline. Only a compact cell graph crosses the Expo bridge. */
internal object Ocr {
    private const val TEXT_REVIEW_THRESHOLD = 0.65f
    private const val GEOMETRY_REVIEW_THRESHOLD = 0.72f

    private val lock = Any()
    @Volatile private var engine: OcrEngine? = null

    suspend fun scan(context: Context, uri: String): String = withContext(Dispatchers.Default) {
        require(uri.isNotBlank()) { "Choose an image before scanning." }
        currentCoroutineContext().ensureActive()
        synchronized(lock) {
            scanLocked(context.applicationContext, uri)
        }.toString()
    }

    fun release() {
        synchronized(lock) {
            engine?.close()
            engine = null
        }
    }

    private fun scanLocked(context: Context, uri: String): JSONObject {
        val started = SystemClock.elapsedRealtime()
        val normalizeStarted = started
        val normalized = ImageNormalizer.prepare(context, uri)
        val normalizeMs = SystemClock.elapsedRealtime() - normalizeStarted
        try {
            val current = engine ?: PaddleOcrEngine(context).also { engine = it }
            val document = current.recognize(normalized.bitmap)
            val grid = GridDetector.detect(
                luminance = normalized.luminance,
                width = normalized.width,
                height = normalized.height,
                tokens = document.tokens.map { it.box },
            )
            val assignments = SpatialTextMapper.assign(grid.cells, document.tokens)
            val warnings = linkedSetOf<String>().apply {
                addAll(normalized.warnings)
                addAll(document.warnings)
                addAll(grid.warnings)
            }
            val cells = JSONArray()
            var hasUncertainCell = false

            for (cell in grid.cells) {
                val assignment = assignments[cell.id]
                val tokens = assignment?.tokens.orEmpty()
                val text = SpatialTextMapper.lines(tokens).joinToString("\n")
                val textConfidence = if (tokens.isEmpty()) null else SpatialTextMapper.confidence(tokens)
                val geometryConfidence = if (tokens.isEmpty()) null else assignment?.geometryConfidence
                val requiresReview = tokens.isNotEmpty() && (
                    assignment?.crossBoundary == true ||
                        (textConfidence != null && textConfidence < TEXT_REVIEW_THRESHOLD) ||
                        (geometryConfidence != null && geometryConfidence < GEOMETRY_REVIEW_THRESHOLD)
                    )
                val cellWarnings = mutableListOf<String>()
                if (assignment?.crossBoundary == true) {
                    cellWarnings.add("Recognized text crosses a detected cell boundary.")
                }
                if (textConfidence != null && textConfidence < TEXT_REVIEW_THRESHOLD) {
                    cellWarnings.add("Text confidence is low; compare this cell with the image.")
                }
                if (geometryConfidence != null && geometryConfidence < GEOMETRY_REVIEW_THRESHOLD) {
                    cellWarnings.add("Text-to-cell alignment is uncertain.")
                }
                if (requiresReview) hasUncertainCell = true
                cellWarnings.forEach(warnings::add)

                val item = JSONObject()
                    .put("id", cell.id)
                    .put("row", cell.row)
                    .put("col", cell.col)
                    .put("rowEnd", cell.row + cell.rowSpan)
                    .put("colEnd", cell.col + cell.colSpan)
                    .put("text", text)
                    .put("rawText", text)
                    .put("confidence", textConfidence?.times(100f) ?: JSONObject.NULL)
                    .put("geometryConfidence", geometryConfidence?.times(100f) ?: JSONObject.NULL)
                    .put("requiresReview", requiresReview)
                    .put("warnings", JSONArray(cellWarnings))
                    .put("sourceCellIds", JSONArray().put(cell.id))

                sourceBounds(normalized.sourcePoints(cell.bounds), normalized.source.width, normalized.source.height)?.let {
                    item.put("sourceBounds", it)
                }
                cells.put(item)
            }

            val noText = document.tokens.isEmpty()
            val unsupported = grid.method == "unsupported" || grid.cells.isEmpty()
            val status = when {
                noText -> "UNREADABLE_IMAGE"
                unsupported -> "UNSUPPORTED_LAYOUT"
                hasUncertainCell || normalized.quality.warnings.isNotEmpty() || grid.warnings.isNotEmpty() || document.warnings.isNotEmpty() -> "NEEDS_CORRECTION"
                else -> "READY_FOR_REVIEW"
            }
            val modelInfo = OcrModelInfo.read(context)
            val timings = JSONObject()
                .put("normalizationMs", normalizeMs)
                .put("coldStartMs", document.timings.coldStartMs)
                .put("preprocessMs", document.timings.preprocessMs)
                .put("detectMs", document.timings.detectMs)
                .put("recognizeMs", document.timings.recognizeMs)
                .put("totalMs", SystemClock.elapsedRealtime() - started)
            val quality = JSONObject()
                .put("score", normalized.quality.score)
                .put("sharpness", normalized.quality.sharpness)
                .put("contrast", normalized.quality.contrast)
                .put("resolution", normalized.quality.resolution)
                .put("blurry", normalized.quality.blurry)
                .put("lowContrast", normalized.quality.lowContrast)
                .put("warnings", JSONArray(normalized.quality.warnings))
            val source = JSONObject()
                .put("width", normalized.source.width)
                .put("height", normalized.source.height)
                .put("exifRotation", normalized.source.exifRotation)
                .put("perspectiveCorrected", normalized.source.perspectiveCorrected)
                .put("deskewDegrees", normalized.source.deskewDegrees)

            return JSONObject()
                .put("schemaVersion", 2)
                .put("status", status)
                .put("rows", (grid.ys.size - 1).coerceAtLeast(0))
                .put("cols", (grid.xs.size - 1).coerceAtLeast(0))
                .put("cells", cells)
                .put("warnings", JSONArray(warnings))
                .put("layoutMethod", grid.method)
                .put("engineId", modelInfo.engine)
                .put("modelVariant", modelInfo.variant)
                .put("modelLicense", modelInfo.license)
                .put("quality", quality)
                .put("timings", timings)
                .put("source", source)
        } finally {
            normalized.recycle()
        }
    }

    private fun sourceBounds(points: List<OcrPoint>, width: Int, height: Int): JSONObject? {
        if (points.size != 4 || width <= 0 || height <= 0) return null
        val left = points.minOf { it.x }.coerceIn(0f, width.toFloat())
        val top = points.minOf { it.y }.coerceIn(0f, height.toFloat())
        val right = points.maxOf { it.x }.coerceIn(0f, width.toFloat())
        val bottom = points.maxOf { it.y }.coerceIn(0f, height.toFloat())
        if (right <= left || bottom <= top) return null
        return JSONObject()
            .put("left", left)
            .put("top", top)
            .put("right", right)
            .put("bottom", bottom)
    }
}
