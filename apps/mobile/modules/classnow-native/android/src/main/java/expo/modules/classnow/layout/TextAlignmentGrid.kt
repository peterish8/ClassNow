package expo.modules.classnow.layout

import expo.modules.classnow.ocr.OcrBounds

/**
 * Grid candidate synthesised from where the OCR text sits, for photos whose ruling
 * lines are too faint to detect (thin grey borders over coloured fills).
 *
 * Columns come from 1-D gap clustering of token x positions, rows from clustering of
 * their vertical extents. Boundaries are the midpoints between neighbouring
 * clusters, plus padded outer bounds. The result is only a *candidate*: the caller
 * scores it against the other grids and keeps the best.
 */
internal object TextAlignmentGrid {
    enum class ColumnAnchor { CENTER, LEFT }

    fun build(
        tokens: List<OcrBounds>,
        width: Int,
        height: Int,
        anchor: ColumnAnchor = ColumnAnchor.CENTER,
    ): DetectedGrid? {
        if (tokens.size < 6) return null
        val medianHeight = tokens.map { it.height }.sorted()[tokens.size / 2].coerceAtLeast(4f)

        val columnGap = maxOf(width * 0.02f, medianHeight * 1.2f)
        val columns = clusterPoints(tokens.indices.map { index -> position(tokens[index], anchor) to index }, columnGap)
        // A stray token between two columns (a merged cell's centre, a title) forms a
        // cluster of one; drop those unless nothing better exists.
        val solidColumns = columns.filter { it.size >= 2 }.ifEmpty { columns }
        val rows = clusterIntervals(tokens.map { it.top to it.bottom }, medianHeight * 0.5f)
        if (solidColumns.size < 2 || rows.size < 2) return null

        val xs = boundaries(
            solidColumns.map { group -> group.minOf { tokens[it].left } to group.maxOf { tokens[it].right } },
            solidColumns.map { group -> group.map { position(tokens[it], anchor) }.average().toFloat() },
            0f,
            width - 1f,
        )
        val ys = boundaries(rows.map { it.first to it.second }, rows.map { (it.first + it.second) / 2f }, 0f, height - 1f)
        if (xs.size < 3 || ys.size < 3 || xs.size > 41 || ys.size > 81 || (xs.size - 1) * (ys.size - 1) > 2400) return null
        return DetectedGrid(
            xs = xs,
            ys = ys,
            cells = GridDetector.plainCells(xs, ys),
            method = "text-aligned",
            warnings = listOf("Columns and rows were inferred from text alignment, so merged cells may be split."),
        )
    }

    private fun position(box: OcrBounds, anchor: ColumnAnchor) = if (anchor == ColumnAnchor.CENTER) box.centerX else box.left

    /** Groups of token indices whose positions are chained by gaps no larger than [gap]. */
    internal fun clusterPoints(points: List<Pair<Float, Int>>, gap: Float): List<List<Int>> {
        if (points.isEmpty()) return emptyList()
        val sorted = points.sortedBy { it.first }
        val groups = ArrayList<MutableList<Int>>()
        var current = mutableListOf(sorted.first().second)
        var last = sorted.first().first
        for ((value, index) in sorted.drop(1)) {
            if (value - last > gap) {
                groups.add(current)
                current = mutableListOf()
            }
            current.add(index)
            last = value
        }
        groups.add(current)
        return groups
    }

    /** Merged (start, end) extents of intervals closer together than [gap]. */
    internal fun clusterIntervals(intervals: List<Pair<Float, Float>>, gap: Float): List<Pair<Float, Float>> {
        if (intervals.isEmpty()) return emptyList()
        val sorted = intervals.sortedBy { it.first }
        val out = ArrayList<Pair<Float, Float>>()
        var start = sorted.first().first
        var end = sorted.first().second
        for ((from, to) in sorted.drop(1)) {
            if (from - end > gap) {
                out.add(start to end)
                start = from
                end = to
            } else if (to > end) end = to
        }
        out.add(start to end)
        return out
    }

    /** Midpoints between neighbouring clusters, framed by padded outer edges. */
    private fun boundaries(extents: List<Pair<Float, Float>>, centres: List<Float>, min: Float, max: Float): List<Float> {
        val pad = 4f
        val lines = ArrayList<Float>()
        lines.add((extents.first().first - pad).coerceAtLeast(min))
        for (i in 0 until extents.size - 1) {
            val gapStart = extents[i].second
            val gapEnd = extents[i + 1].first
            // Overlapping extents (left-aligned text of unequal width): split between the centroids.
            lines.add(if (gapEnd > gapStart) (gapStart + gapEnd) / 2f else (centres[i] + centres[i + 1]) / 2f)
        }
        lines.add((extents.last().second + pad).coerceAtMost(max))
        // Boundaries closer than a few pixels would produce degenerate cells.
        val spaced = ArrayList<Float>()
        for (value in lines.sorted()) if (spaced.isEmpty() || value - spaced.last() >= 6f) spaced.add(value)
        return spaced
    }
}
