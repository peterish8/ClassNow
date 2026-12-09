package expo.modules.classnow.layout

/**
 * Grid candidate from colour-band edges, for tables whose cells are separated by
 * fills (lavender / blue / yellow / pink) rather than strong rules.
 *
 * A column edge is an x where the mean colour of the few pixels on its left differs
 * sharply from the few on its right for a large share of the sampled rows; row edges
 * are the same test across columns. Text strokes change colour too, but only in a
 * small share of rows, so a coverage threshold separates them from real bands.
 */
internal object ColorBandGrid {
    private const val WINDOW = 3
    private const val COLOR_STEP = 36
    private const val MIN_SHARE = 0.45f
    private const val MIN_SPACING = 14

    /** [pixels] are ARGB ints (as from `Bitmap.getPixels`). */
    fun detect(pixels: IntArray, width: Int, height: Int): DetectedGrid? {
        if (width < 80 || height < 60 || pixels.size < width * height) return null
        val xEdges = edges(pixels, width, height, vertical = true)
        val yEdges = edges(pixels, width, height, vertical = false)
        val xs = frame(xEdges, width)
        val ys = frame(yEdges, height)
        if (xs.size < 3 || ys.size < 3 || xs.size > 41 || ys.size > 81 || (xs.size - 1) * (ys.size - 1) > 2400) return null
        return DetectedGrid(
            xs = xs,
            ys = ys,
            cells = GridDetector.plainCells(xs, ys),
            method = "color-bands",
            warnings = listOf("Columns and rows were inferred from colour changes, so merged cells may be split."),
        )
    }

    private fun frame(inner: List<Float>, size: Int): List<Float> {
        val lines = ArrayList<Float>()
        if (inner.isEmpty() || inner.first() > MIN_SPACING) lines.add(0f)
        lines.addAll(inner)
        if (inner.isEmpty() || size - 1f - inner.last() > MIN_SPACING) lines.add(size - 1f)
        return lines
    }

    private fun edges(pixels: IntArray, width: Int, height: Int, vertical: Boolean): List<Float> {
        val length = if (vertical) width else height
        val across = if (vertical) height else width
        val sampleStep = (across / 120).coerceAtLeast(1)
        val share = FloatArray(length)
        for (position in WINDOW until length - WINDOW) {
            var changed = 0
            var samples = 0
            var line = 0
            while (line < across) {
                val before = meanColor(pixels, width, position - WINDOW, position - 1, line, vertical)
                val after = meanColor(pixels, width, position + 1, position + WINDOW, line, vertical)
                if (distance(before, after) >= COLOR_STEP) changed++
                samples++
                line += sampleStep
            }
            share[position] = changed.toFloat() / samples
        }
        // Keep local maxima above the threshold, at least MIN_SPACING apart.
        val picked = ArrayList<Float>()
        var position = WINDOW
        while (position < length - WINDOW) {
            if (share[position] >= MIN_SHARE) {
                var best = position
                var end = position
                while (end + 1 < length - WINDOW && share[end + 1] >= MIN_SHARE) {
                    end++
                    if (share[end] > share[best]) best = end
                }
                val centre = (best + end) / 2f
                if (picked.isEmpty() || centre - picked.last() >= MIN_SPACING) picked.add(centre)
                position = end + 1
            } else position++
        }
        return picked
    }

    /** Mean (r, g, b) of pixels `from..to` along the axis, at a fixed cross position. */
    private fun meanColor(pixels: IntArray, width: Int, from: Int, to: Int, cross: Int, vertical: Boolean): IntArray {
        var r = 0
        var g = 0
        var b = 0
        for (i in from..to) {
            val color = if (vertical) pixels[cross * width + i] else pixels[i * width + cross]
            r += color shr 16 and 0xFF
            g += color shr 8 and 0xFF
            b += color and 0xFF
        }
        val n = to - from + 1
        return intArrayOf(r / n, g / n, b / n)
    }

    private fun distance(a: IntArray, b: IntArray): Int = kotlin.math.abs(a[0] - b[0]) + kotlin.math.abs(a[1] - b[1]) + kotlin.math.abs(a[2] - b[2])
}
