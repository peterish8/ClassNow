package expo.modules.classnow.pipeline

import expo.modules.classnow.imaging.ImageNormalizer
import expo.modules.classnow.layout.CellRole
import expo.modules.classnow.layout.GridDetector
import expo.modules.classnow.layout.LogicalSlotMapper
import expo.modules.classnow.layout.MappedCell
import expo.modules.classnow.layout.SpatialTextMapper
import expo.modules.classnow.layout.TableModel
import expo.modules.classnow.ocr.OcrBounds
import expo.modules.classnow.ocr.OcrDocument
import expo.modules.classnow.ocr.OcrEngine
import expo.modules.classnow.ocr.OcrToken
import android.os.SystemClock
import kotlin.math.roundToInt

/**
 * Timetable import orchestrator.
 *
 * Pass 1 recognizes the normalized image once and reconstructs the table. Pass 2
 * re-reads only the handful of cells whose text or geometry is doubtful, at a
 * larger scale, and re-runs layout. Retries are capped, so a bad image always
 * terminates with warnings instead of looping.
 */
internal class TimetableImportEngine(private val ocr: OcrEngine) {
    private val lock = Any()

    fun import(context: android.content.Context, uri: String): ImportResult = synchronized(lock) {
        val started = SystemClock.elapsedRealtime()
        val normalized = ImageNormalizer.prepare(context, uri)
        val decodeMs = SystemClock.elapsedRealtime() - started
        try {
            val ocrStarted = SystemClock.elapsedRealtime()
            val document = ocr.recognize(normalized.bitmap)
            val ocrMs = SystemClock.elapsedRealtime() - ocrStarted
            val warnings = (normalized.warnings + document.warnings).toMutableList()

            val layoutStarted = SystemClock.elapsedRealtime()
            var model = buildModel(normalized.luminance, normalized.width, normalized.height, document.tokens, warnings)
            val layoutMs = SystemClock.elapsedRealtime() - layoutStarted

            val rescanStarted = SystemClock.elapsedRealtime()
            var tokens = document.tokens
            var rescanned = 0
            var passes = 1
            val candidates = ConfidenceEvaluator.rescanCandidates(model)
            if (candidates.isNotEmpty()) {
                val replacements = HashMap<String, List<OcrToken>>()
                for (cell in candidates) {
                    val replacement = rescan(normalized, cell, document.engineId) ?: continue
                    if (replacement.isEmpty()) continue
                    val existing = tokens.filter { token -> token.id in cell.tokens.map { it.id } }
                    val before = SpatialTextMapper.confidence(existing)
                    val after = SpatialTextMapper.confidence(replacement)
                    val oldLength = existing.sumOf { it.text.length }
                    val newLength = replacement.sumOf { it.text.length }
                    if (after > before + 0.02f && newLength >= oldLength * 0.8f) {
                        replacements[cell.cell.id] = replacement
                        rescanned++
                    }
                }
                if (replacements.isNotEmpty()) {
                    val dropped = candidates
                        .filter { replacements.containsKey(it.cell.id) }
                        .flatMap { candidate -> candidate.tokens.map { token -> token.id } }
                        .toSet()
                    tokens = tokens.filter { it.id !in dropped } + replacements.values.flatten()
                    model = buildModel(normalized.luminance, normalized.width, normalized.height, tokens, warnings)
                    passes = 2
                    warnings.add("Re-read $rescanned uncertain cell${if (rescanned == 1) "" else "s"} at higher magnification.")
                }
            }
            val rescanMs = SystemClock.elapsedRealtime() - rescanStarted

            val status = ConfidenceEvaluator.status(model, document.tokens.size)
            if (status == ImportStatus.UNREADABLE_IMAGE && document.tokens.isEmpty()) {
                warnings.add("No text was recognised. Try a brighter, sharper, straight-on photo of the whole table.")
            }
            if (status == ImportStatus.UNSUPPORTED_LAYOUT) {
                warnings.add("The table structure could not be reconstructed. Check the image or enter this timetable manually.")
            }

            val quads = HashMap<String, List<expo.modules.classnow.ocr.OcrPoint>>()
            for (cell in model.cells) quads[cell.cell.id] = normalized.sourcePoints(cell.cell.bounds)

            ImportResult(
                status = status,
                engine = document.engineId,
                modelVariant = document.engineId.substringAfterLast('-'),
                source = normalized.source,
                quality = normalized.quality,
                table = model,
                timings = StageTimings(
                    decodeMs = decodeMs,
                    ocrMs = ocrMs,
                    layoutMs = layoutMs,
                    rescanMs = rescanMs,
                    totalMs = SystemClock.elapsedRealtime() - started,
                ),
                ocrTimings = document.timings,
                warnings = warnings.distinct(),
                passes = passes,
                rescannedCells = rescanned,
                cellQuads = quads,
            )
        } finally {
            normalized.recycle()
        }
    }

    /**
     * Manual rescan of a single region (review screen "re-read this cell").
     * The image is re-normalized so coordinates from the last import stay valid;
     * nothing is cached between calls.
     */
    fun readCell(context: android.content.Context, uri: String, left: Float, top: Float, right: Float, bottom: Float): String {
        val normalized = ImageNormalizer.prepare(context, uri)
        try {
            val cropLeft = (left - 3f).coerceAtLeast(0f).toInt()
            val cropTop = (top - 3f).coerceAtLeast(0f).toInt()
            val cropRight = (right + 3f).coerceAtMost(normalized.width.toFloat()).toInt()
            val cropBottom = (bottom + 3f).coerceAtMost(normalized.height.toFloat()).toInt()
            if (cropRight - cropLeft < 8 || cropBottom - cropTop < 8) return "{}"
            val crop = android.graphics.Bitmap.createBitmap(normalized.bitmap, cropLeft, cropTop, cropRight - cropLeft, cropBottom - cropTop)
            val factor = 3f
            val scaled = android.graphics.Bitmap.createScaledBitmap(crop, crop.width * 3, crop.height * 3, true)
            crop.recycle()
            val document = try {
                ocr.recognize(scaled)
            } finally {
                scaled.recycle()
            }
            return org.json.JSONObject()
                .put("text", SpatialTextMapper.lines(document.tokens).joinToString("\n"))
                .put("confidence", SpatialTextMapper.confidence(document.tokens).toDouble())
                .put("engine", document.engineId)
                .toString()
        } finally {
            normalized.recycle()
        }
    }

    private fun buildModel(luminance: IntArray, width: Int, height: Int, tokens: List<OcrToken>, warnings: MutableList<String>): TableModel {
        val boxes = tokens.map { it.box }
        val initial = GridDetector.detect(luminance, width, height, boxes)
        fun mapGrid(grid: expo.modules.classnow.layout.DetectedGrid): TableModel {
        val candidateWarnings = grid.warnings.toMutableList()
        val assignments = SpatialTextMapper.assign(grid.cells, tokens)
        val cells = grid.cells.map { cell ->
            val assignment = assignments[cell.id]
            val cellTokens = assignment?.tokens ?: emptyList()
            val lines = SpatialTextMapper.lines(cellTokens)
            MappedCell(
                cell = cell,
                role = CellRole.EMPTY,
                text = lines.joinToString("\n"),
                lines = lines,
                confidence = SpatialTextMapper.confidence(cellTokens),
                geometryConfidence = assignment?.geometryConfidence ?: 1f,
                tokens = cellTokens,
            )
        }
        return LogicalSlotMapper.build(grid, cells, candidateWarnings)
        }
        fun score(model: TableModel): Float {
            if (model.days.isEmpty() || model.regions.isEmpty()) return -100f
            val assigned = model.cells.flatMap { it.tokens }.map { it.id }.toSet().size
            val coverage = assigned.toFloat() / tokens.size.coerceAtLeast(1)
            val inlineTime = Regex("""\\d{1,2}[:;.]\\d{2}.*[-–—].*\\d{1,2}[:;.]\\d{2}""")
            val usable = model.regions.count { it.days.isNotEmpty() && (it.timeFrom >= 0 || it.allDay || inlineTime.containsMatchIn(it.subjectText)) }
            val ratio = usable.toFloat() / model.regions.size.coerceAtLeast(1)
            val geometry = model.regions.map { it.geometryConfidence }.average().toFloat()
            return 3f * coverage + 4f * ratio + geometry +
                model.days.size.coerceAtMost(7) * 0.3f + model.times.size.coerceAtMost(10) * 0.1f
        }
        val primary = mapGrid(initial)
        // Fast path for a well-supported ruled table. Reuse OCR tokens for alternatives.
        val alternatives = mutableListOf(primary)
        if (primary.days.size < 3 || primary.times.isEmpty() ||
            primary.regions.any { it.days.isEmpty() || (it.timeFrom < 0 && !it.allDay) } ||
            primary.regions.any { it.geometryConfidence < 0.6f }) {
            for (strategy in listOf("contrast", "text")) {
                val grid = GridDetector.detect(luminance, width, height, boxes, strategy)
                if (grid.xs == initial.xs && grid.ys == initial.ys) continue
                alternatives.add(mapGrid(grid))
            }
        }
        val candidate = alternatives.maxByOrNull { score(it) } ?: primary
        val best = if (score(candidate) > score(primary) + 0.35f) candidate else primary
        if (best !== primary) warnings.add("Used an alternative table layout inferred from the same OCR text. Review the mapping.")
        warnings.addAll(best.warnings)
        return best
    }

    /**
     * Magnified re-read of one cell. The crop is upscaled before recognition and
     * the resulting tokens are mapped back into work-image coordinates.
     */
    private fun rescan(normalized: expo.modules.classnow.imaging.NormalizedImage, cell: MappedCell, engineId: String): List<OcrToken>? {
        val bounds = cell.cell.bounds
        val left = (bounds.left - 3f).coerceAtLeast(0f).toInt()
        val top = (bounds.top - 3f).coerceAtLeast(0f).toInt()
        val right = (bounds.right + 3f).coerceAtMost(normalized.width.toFloat()).toInt()
        val bottom = (bounds.bottom + 3f).coerceAtMost(normalized.height.toFloat()).toInt()
        val width = right - left
        val height = bottom - top
        if (width < 8 || height < 8) return null
        val factor = when {
            height < 40 -> 4f
            height < 80 -> 3f
            height < 140 -> 2f
            else -> 1.5f
        }
        val crop = try {
            android.graphics.Bitmap.createBitmap(normalized.bitmap, left, top, width, height)
        } catch (_: Throwable) {
            return null
        }
        val scaled = if (factor > 1f) {
            android.graphics.Bitmap.createScaledBitmap(crop, (width * factor).roundToInt(), (height * factor).roundToInt(), true).also { crop.recycle() }
        } else crop
        return try {
            val document: OcrDocument = ocr.recognize(scaled)
            document.tokens.mapIndexed { index, token ->
                val box = OcrBounds(
                    left + token.box.left / factor,
                    top + token.box.top / factor,
                    left + token.box.right / factor,
                    top + token.box.bottom / factor,
                )
                token.copy(
                    id = "r${cell.cell.id}_$index",
                    box = box,
                    quad = listOf(
                        expo.modules.classnow.ocr.OcrPoint(box.left, box.top),
                        expo.modules.classnow.ocr.OcrPoint(box.right, box.top),
                        expo.modules.classnow.ocr.OcrPoint(box.right, box.bottom),
                        expo.modules.classnow.ocr.OcrPoint(box.left, box.bottom),
                    ),
                    engineId = engineId,
                )
            }
        } catch (_: Throwable) {
            emptyList()
        } finally {
            if (!scaled.isRecycled) scaled.recycle()
        }
    }
}
