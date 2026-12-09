package expo.modules.classnow.pipeline

import expo.modules.classnow.ocr.OcrBounds
import expo.modules.classnow.ocr.OcrPoint
import expo.modules.classnow.ocr.OcrToken

/** Helpers for the small-text tiled OCR pass: tile geometry, coordinate mapping and de-duplication. */
internal object TokenMerger {
    /** Boxes whose overlap exceeds either measure are the same piece of text. */
    private const val SAME_IOU = 0.45f
    private const val SAME_CONTAINMENT = 0.8f

    /** 2x2 tiles that overlap by [overlap] of a tile, as (left, top, right, bottom) pixels. */
    fun tileRects(width: Int, height: Int, overlap: Float = 0.12f): List<IntArray> {
        val tileWidth = Math.ceil((width / (2f - overlap)).toDouble()).toInt().coerceAtMost(width)
        val tileHeight = Math.ceil((height / (2f - overlap)).toDouble()).toInt().coerceAtMost(height)
        val rects = ArrayList<IntArray>(4)
        for (row in 0..1) for (col in 0..1) {
            val left = if (col == 0) 0 else width - tileWidth
            val top = if (row == 0) 0 else height - tileHeight
            rects.add(intArrayOf(left, top, left + tileWidth, top + tileHeight))
        }
        return rects
    }

    /** Moves tokens recognised in an upscaled tile back to full-image coordinates. */
    fun toFullImage(tokens: List<OcrToken>, tileLeft: Int, tileTop: Int, scale: Float, prefix: String): List<OcrToken> =
        tokens.mapIndexed { index, token ->
            val box = OcrBounds(
                tileLeft + token.box.left / scale,
                tileTop + token.box.top / scale,
                tileLeft + token.box.right / scale,
                tileTop + token.box.bottom / scale,
            )
            token.copy(
                id = "$prefix$index",
                box = box,
                quad = listOf(
                    OcrPoint(box.left, box.top),
                    OcrPoint(box.right, box.top),
                    OcrPoint(box.right, box.bottom),
                    OcrPoint(box.left, box.bottom),
                ),
            )
        }

    fun iou(a: OcrBounds, b: OcrBounds): Float {
        val inter = a.intersectX(b) * a.intersectY(b)
        val union = a.area + b.area - inter
        return if (union <= 0f) 0f else inter / union
    }

    private fun containment(a: OcrBounds, b: OcrBounds): Float {
        val inter = a.intersectX(b) * a.intersectY(b)
        val smaller = minOf(a.area, b.area)
        return if (smaller <= 0f) 0f else inter / smaller
    }

    /**
     * Adds [extra] to [base], skipping duplicates. For a duplicate the better reading
     * wins: a clearly wider box is preferred (a tile edge truncates text), otherwise
     * the higher confidence. Ids are reassigned in reading order so the result is
     * deterministic.
     */
    fun merge(base: List<OcrToken>, extra: List<OcrToken>): List<OcrToken> {
        val result = base.toMutableList()
        for (candidate in extra) {
            val matches = result.indices.filter { index ->
                val box = result[index].box
                iou(box, candidate.box) >= SAME_IOU || containment(box, candidate.box) >= SAME_CONTAINMENT
            }
            if (matches.isEmpty()) {
                result.add(candidate)
                continue
            }
            val existingIndex = matches.maxByOrNull { iou(result[it].box, candidate.box) }!!
            val existing = result[existingIndex]
            val widthRatio = candidate.box.width / existing.box.width.coerceAtLeast(1f)
            val candidateWins = when {
                widthRatio > 1.25f -> true
                widthRatio < 0.8f -> false
                else -> candidate.confidence > existing.confidence
            }
            if (candidateWins) {
                result[existingIndex] = candidate
                // Anything else the wider reading swallowed is a duplicate too.
                for (other in matches.filter { it != existingIndex }.sortedDescending()) result.removeAt(other)
            }
        }
        return result
            .sortedWith(compareBy({ Math.round(it.box.centerY / 4f) }, { it.box.left }))
            .mapIndexed { index, token -> token.copy(id = "t$index") }
    }

    /** Median token height, used to decide whether the text is too small for one pass. */
    fun medianHeight(tokens: List<OcrToken>): Float =
        if (tokens.isEmpty()) 0f else tokens.map { it.box.height }.sorted()[tokens.size / 2]
}
