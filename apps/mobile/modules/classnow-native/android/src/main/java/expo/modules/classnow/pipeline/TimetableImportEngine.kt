package expo.modules.classnow.pipeline

import expo.modules.classnow.imaging.ImageNormalizer
import expo.modules.classnow.layout.CellRole
import expo.modules.classnow.layout.ColorBandGrid
import expo.modules.classnow.layout.GridDetector
import expo.modules.classnow.layout.TextAlignmentGrid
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

    private companion object {
        /** Median OCR line height (px) below which a tiled second pass is attempted. */
        const val SMALL_TEXT_HEIGHT = 14f
        const val TILING_MIN_SIDE = 700
        /** Skip tiling when one full pass already took this long (slow device / huge image). */
        const val TILING_MAX_FIRST_PASS_MS = 12_000L
        /** Tiles are not started once the whole import has run this long. */
        const val TILING_BUDGET_MS = 45_000L
    }

    fun import(context: android.content.Context, uri: String): ImportResult = synchronized(lock) {
        val started = SystemClock.elapsedRealtime()
        val normalized = ImageNormalizer.prepare(context, uri)
        val decodeMs = SystemClock.elapsedRealtime() - started
        try {
            val ocrStarted = SystemClock.elapsedRealtime()
            val document = ocr.recognize(normalized.bitmap)
            var ocrMs = SystemClock.elapsedRealtime() - ocrStarted
            val warnings = (normalized.warnings + document.warnings).toMutableList()

            val layoutStarted = SystemClock.elapsedRealtime()
            // Colour-band grid candidate: computed once, only if a weak layout asks for it.
            val colorGrid = lazy {
                runCatching {
                    val pixels = IntArray(normalized.width * normalized.height)
                    normalized.bitmap.getPixels(pixels, 0, normalized.width, 0, 0, normalized.width, normalized.height)
                    ColorBandGrid.detect(pixels, normalized.width, normalized.height)
                }.getOrNull()
            }
            var baseTokens = document.tokens
            val modelWarnings = mutableListOf<String>()
            var model = buildModel(normalized.luminance, normalized.width, normalized.height, baseTokens, modelWarnings, colorGrid)
            val layoutMs = SystemClock.elapsedRealtime() - layoutStarted

            // Small text: when the recognised lines are only a few pixels tall, re-read the
            // photo in four magnified, overlapping tiles and keep that reading if it maps better.
            if (TokenMerger.medianHeight(baseTokens) in 1f..SMALL_TEXT_HEIGHT && ocrMs <= TILING_MAX_FIRST_PASS_MS &&
                minOf(normalized.width, normalized.height) >= TILING_MIN_SIDE) {
                val tileStarted = SystemClock.elapsedRealtime()
                val tiled = tiledTokens(normalized, baseTokens, started)
                ocrMs += SystemClock.elapsedRealtime() - tileStarted
                if (tiled != null) {
                    val tiledWarnings = mutableListOf<String>()
                    val tiledModel = buildModel(normalized.luminance, normalized.width, normalized.height, tiled, tiledWarnings, colorGrid)
                    if (modelScore(tiledModel, tiled.size) > modelScore(model, baseTokens.size) + 0.2f) {
                        model = tiledModel
                        baseTokens = tiled
                        modelWarnings.clear()
                        modelWarnings.addAll(tiledWarnings)
                        warnings.add("The text was small, so the photo was re-read in magnified sections.")
                    }
                }
            }
            warnings.addAll(modelWarnings)

            val rescanStarted = SystemClock.elapsedRealtime()
            var tokens = baseTokens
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
                    model = buildModel(normalized.luminance, normalized.width, normalized.height, tokens, warnings, colorGrid)
                    passes = 2
                    warnings.add("Re-read $rescanned uncertain cell${if (rescanned == 1) "" else "s"} at higher magnification.")
                }
            }
            val rescanMs = SystemClock.elapsedRealtime() - rescanStarted

            val status = ConfidenceEvaluator.status(model, baseTokens.size)
            if (status == ImportStatus.UNREADABLE_IMAGE && baseTokens.isEmpty()) {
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

    /**
     * Four overlapping, 2x-magnified tiles recognised separately and merged into the
     * first-pass tokens. Bounded by a wall-clock budget: tiles that would start after
     * [TILING_BUDGET_MS] are skipped, and a partial result is still usable.
     */
    private fun tiledTokens(
        normalized: expo.modules.classnow.imaging.NormalizedImage,
        baseTokens: List<OcrToken>,
        started: Long,
    ): List<OcrToken>? {
        val scale = 2f
        var merged = baseTokens
        var read = 0
        for ((tileIndex, rect) in TokenMerger.tileRects(normalized.width, normalized.height).withIndex()) {
            if (SystemClock.elapsedRealtime() - started > TILING_BUDGET_MS) break
            val width = rect[2] - rect[0]
            val height = rect[3] - rect[1]
            if (width < 64 || height < 64) continue
            val crop = try {
                android.graphics.Bitmap.createBitmap(normalized.bitmap, rect[0], rect[1], width, height)
            } catch (_: Throwable) {
                continue
            }
            val scaled = try {
                android.graphics.Bitmap.createScaledBitmap(crop, (width * scale).roundToInt(), (height * scale).roundToInt(), true)
            } catch (_: Throwable) {
                crop.recycle()
                continue
            }
            if (scaled !== crop) crop.recycle()
            try {
                val tile = ocr.recognize(scaled)
                merged = TokenMerger.merge(merged, TokenMerger.toFullImage(tile.tokens, rect[0], rect[1], scale, "k${tileIndex}_"))
                read++
            } catch (_: Throwable) {
                // A failed tile only loses that tile.
            } finally {
                if (!scaled.isRecycled) scaled.recycle()
            }
        }
        return if (read > 0) merged else null
    }

    /** How well a reconstructed table explains the OCR text; higher is better. */
    private fun modelScore(model: TableModel, tokenCount: Int): Float {
        if (model.days.isEmpty() || model.regions.isEmpty()) return -100f
        val assigned = model.cells.flatMap { it.tokens }.map { it.id }.toSet().size
        val coverage = assigned.toFloat() / tokenCount.coerceAtLeast(1)
        val inlineTime = Regex("""\d{1,2}[:;.]\d{2}.*[-–—].*\d{1,2}[:;.]\d{2}""")
        val usable = model.regions.count { it.days.isNotEmpty() && (it.timeFrom >= 0 || it.allDay || inlineTime.containsMatchIn(it.subjectText)) }
        val ratio = usable.toFloat() / model.regions.size.coerceAtLeast(1)
        val geometry = model.regions.map { it.geometryConfidence }.average().toFloat()
        return 3f * coverage + 4f * ratio + geometry +
            model.days.size.coerceAtMost(7) * 0.3f + model.times.size.coerceAtMost(10) * 0.1f
    }

    private fun buildModel(
        luminance: IntArray,
        width: Int,
        height: Int,
        tokens: List<OcrToken>,
        warnings: MutableList<String>,
        colorGrid: Lazy<expo.modules.classnow.layout.DetectedGrid?>,
    ): TableModel {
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
        fun score(model: TableModel) = modelScore(model, tokens.size)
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
            // Grids synthesised from the text itself and from fill colours, for faint or missing rules.
            val synthesised = listOfNotNull(
                TextAlignmentGrid.build(boxes, width, height, TextAlignmentGrid.ColumnAnchor.CENTER),
                TextAlignmentGrid.build(boxes, width, height, TextAlignmentGrid.ColumnAnchor.LEFT),
                colorGrid.value,
            )
            for (grid in synthesised) {
                if (grid.xs == initial.xs && grid.ys == initial.ys) continue
                alternatives.add(runCatching { mapGrid(grid) }.getOrNull() ?: continue)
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
