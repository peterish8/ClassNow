package expo.modules.classnow.ocr

/** A point in image space (pixels of whichever bitmap the consumer is working with). */
internal data class OcrPoint(val x: Float, val y: Float)

/** Axis-aligned bounds in work-image pixels. */
internal data class OcrBounds(val left: Float, val top: Float, val right: Float, val bottom: Float) {
    val width: Float get() = right - left
    val height: Float get() = bottom - top
    val area: Float get() = (right - left).coerceAtLeast(0f) * (bottom - top).coerceAtLeast(0f)
    val centerX: Float get() = (left + right) / 2f
    val centerY: Float get() = (top + bottom) / 2f

    fun intersectX(other: OcrBounds): Float = (minOf(right, other.right) - maxOf(left, other.left)).coerceAtLeast(0f)
    fun intersectY(other: OcrBounds): Float = (minOf(bottom, other.bottom) - maxOf(top, other.top)).coerceAtLeast(0f)

    /** Fraction of this box covered horizontally by [other]. */
    fun overlapX(other: OcrBounds): Float = if (width <= 0f) 0f else intersectX(other) / width

    /** Fraction of this box covered vertically by [other]. */
    fun overlapY(other: OcrBounds): Float = if (height <= 0f) 0f else intersectY(other) / height

    fun union(other: OcrBounds) = OcrBounds(
        minOf(left, other.left),
        minOf(top, other.top),
        maxOf(right, other.right),
        maxOf(bottom, other.bottom),
    )

    fun contains(x: Float, y: Float): Boolean = x >= left && x <= right && y >= top && y <= bottom

    fun expand(dx: Float, dy: Float = dx) = OcrBounds(left - dx, top - dy, right + dx, bottom + dy)
}

/**
 * One recognized text line. [confidence] is the recognition score (0..1) and
 * [detectorScore] the DB probability of the region; they are kept apart because
 * they fail in different ways.
 */
internal data class OcrToken(
    val id: String,
    val text: String,
    val confidence: Float,
    val box: OcrBounds,
    val quad: List<OcrPoint>,
    val detectorScore: Float,
    val engineId: String,
)

internal data class OcrTimings(
    val coldStartMs: Long,
    val preprocessMs: Long,
    val detectMs: Long,
    val recognizeMs: Long,
    val totalMs: Long,
)

internal data class OcrDocument(
    val engineId: String,
    val width: Int,
    val height: Int,
    val tokens: List<OcrToken>,
    val timings: OcrTimings,
    val warnings: List<String> = emptyList(),
)
