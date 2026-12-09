package expo.modules.classnow.layout

import expo.modules.classnow.ocr.OcrBounds

internal data class GridCell(
    val id: String,
    val row: Int,
    val col: Int,
    val rowSpan: Int,
    val colSpan: Int,
    val bounds: OcrBounds,
)

internal data class DetectedGrid(
    val xs: List<Float>,
    val ys: List<Float>,
    val cells: List<GridCell>,
    val method: String,
    val warnings: List<String>,
)

/**
 * Adaptive table reconstruction from pixels.
 *
 * Lines are treated as *segments*, not as assumptions: a horizontal line that
 * stops halfway across the table only merges the cells it actually separates.
 * Boundary presence is verified locally for every pair of neighbouring cells,
 * which is what makes partial rules, unequal row heights and merged columns work.
 *
 * When there is no usable ruling, anchors are inferred from text clusters
 * (borderless layout) instead of inventing a template.
 */
internal object GridDetector {
    private const val BOUNDARY_COVERAGE = 0.55f

    fun detect(luminance: IntArray, width: Int, height: Int, tokens: List<OcrBounds>, strategy: String = "auto"): DetectedGrid {
        require(width > 40 && height > 30) { "The table is too small to analyse." }
        val threshold = ImagePixelsOtsu(luminance).coerceAtMost(105)
        val dark = BooleanArray(luminance.size)
        for (i in luminance.indices) dark[i] = luminance[i] <= threshold

        val columns = contentRange(dark, width, height, vertical = true)
        val rows = contentRange(dark, width, height, vertical = false)
        val vertical = findLines(dark, width, vertical = true, columns, rows)
        val horizontal = findLines(dark, width, vertical = false, rows, columns)
        val warnings = mutableListOf<String>()

        if ((strategy == "auto" || strategy == "dark") && vertical.size >= 3 && horizontal.size >= 3) {
            val xs = extendOuter(vertical.distinct().sorted().map { it.toFloat() }, tokens, width, true)
            val ys = extendOuter(horizontal.distinct().sorted().map { it.toFloat() }, tokens, height, false)
            if (xs.size >= 3 && ys.size >= 3) {
                val cells = buildCells(xs, ys, dark, dark, width, height, warnings)
                if (cells.isNotEmpty()) {
                    return DetectedGrid(xs, ys, cells, "wired", warnings)
                }
            }
        }

        // Rendered screenshots can have gray, anti-aliased rules. Compare each
        // line to its surroundings before falling back to word-box geometry.
        val verticalContrast = contrastRules(luminance, width, height, vertical = true)
        val horizontalContrast = contrastRules(luminance, width, height, vertical = false)
        if (strategy != "text" && verticalContrast.first.size >= 3 && horizontalContrast.first.size >= 3) {
            val xs = extendOuter(verticalContrast.first.map(Int::toFloat), tokens, width, true)
            val ys = extendOuter(horizontalContrast.first.map(Int::toFloat), tokens, height, false)
            val cells = buildCells(xs, ys, verticalContrast.second, horizontalContrast.second, width, height, warnings)
            if (cells.isNotEmpty()) return DetectedGrid(xs, ys, cells, "wired", warnings)
        }

        // Borderless: infer anchors from text geometry only.
        val anchors = borderlessAnchors(tokens, width, height)
        if (anchors == null) {
            return DetectedGrid(emptyList(), emptyList(), emptyList(), "unsupported", listOf("No table grid or text columns were detected."))
        }
        warnings.add("No visible rules were found, so columns and rows were inferred from text positions.")
        val cells = buildPlainCells(anchors.first, anchors.second)
        return DetectedGrid(anchors.first, anchors.second, cells, "borderless", warnings)
    }

    /**
     * Extent of the table: rows and columns that differ from the page
     * background. Thick uniform margins stay outside the analysed region.
     */
    private fun contentRegion(luminance: IntArray, width: Int, height: Int): IntArray? {
        if (width < 40 || height < 40) return null
        val histogram = IntArray(256)
        for (x in 0 until width) {
            histogram[luminance[x]]++
            histogram[luminance[(height - 1) * width + x]]++
        }
        var seen = 0
        var background = 255
        val borderCount = width * 2
        for (value in 0..255) {
            seen += histogram[value]
            if (seen >= borderCount / 2) {
                background = value
                break
            }
        }
        val rowHits = IntArray(height)
        val columnHits = IntArray(width)
        val step = if (width * height > 1_500_000) 2 else 1
        var y = 0
        while (y < height) {
            val row = y * width
            var x = 0
            while (x < width) {
                if (kotlin.math.abs(luminance[row + x] - background) > 26) {
                    rowHits[y]++
                    columnHits[x]++
                }
                x += step
            }
            y += step
        }
        val minRow = maxOf(1, (width / step) / 200)
        val minColumn = maxOf(1, (height / step) / 200)
        var top = -1
        var bottom = -1
        for (i in 0 until height) if (rowHits[i] >= minRow) { top = i; break }
        for (i in height - 1 downTo 0) if (rowHits[i] >= minRow) { bottom = i; break }
        var left = -1
        var right = -1
        for (i in 0 until width) if (columnHits[i] >= minColumn) { left = i; break }
        for (i in width - 1 downTo 0) if (columnHits[i] >= minColumn) { right = i; break }
        if (top < 0 || left < 0 || bottom - top < 60 || right - left < 80) return null
        return intArrayOf(left, top, right, bottom)
    }

    private fun ImagePixelsOtsu(luminance: IntArray): Int {
        val histogram = IntArray(256)
        for (value in luminance) histogram[value.coerceIn(0, 255)]++
        val total = luminance.size.toDouble()
        var sum = 0.0
        for (i in 0..255) sum += i * histogram[i]
        var sumBackground = 0.0
        var weightBackground = 0.0
        var best = 0.0
        var threshold = 128
        for (t in 0..255) {
            weightBackground += histogram[t]
            if (weightBackground == 0.0) continue
            val weightForeground = total - weightBackground
            if (weightForeground == 0.0) break
            sumBackground += t * histogram[t]
            val meanBackground = sumBackground / weightBackground
            val meanForeground = (sum - sumBackground) / weightForeground
            val between = weightBackground * weightForeground * (meanBackground - meanForeground) * (meanBackground - meanForeground)
            if (between > best) {
                best = between
                threshold = t
            }
        }
        return threshold
    }

    /**
     * Candidate line positions: rows/columns whose longest dark run is a
     * meaningful fraction of the table. Partial rules are kept because the run
     * test is local, not global.
     */
    private fun contentRange(dark: BooleanArray, width: Int, height: Int, vertical: Boolean): IntRange {
        val span = if (vertical) width else height
        val length = if (vertical) height else width
        val positions = (0 until span).filter { position ->
            var light = 0
            for (i in 0 until length) {
                if (!dark[if (vertical) i * width + position else position * width + i]) light++
            }
            light >= length / 4
        }
        if (positions.isEmpty()) return 0 until span
        // Include the border immediately outside the populated portion.
        return (positions.first() - 2).coerceAtLeast(0)..(positions.last() + 2).coerceAtMost(span - 1)
    }

    private fun findLines(
        dark: BooleanArray,
        width: Int,
        vertical: Boolean,
        positions: IntRange,
        samples: IntRange,
    ): List<Int> {
        val length = samples.last - samples.first + 1
        val minRun = maxOf(8, length / 18)
        val hits = ArrayList<Int>()
        for (position in positions) {
            var run = 0
            var longest = 0
            var covered = 0
            for (i in samples) {
                val on = if (vertical) dark[i * width + position] else dark[position * width + i]
                if (on) {
                    run++
                    covered++
                    if (run > longest) longest = run
                } else {
                    run = 0
                }
            }
            if (longest >= minRun && covered >= length / 12) hits.add(position)
        }
        return clusterPositions(hits, tolerance = 2)
    }

    private fun clusterPositions(positions: List<Int>, tolerance: Int): List<Int> {
        if (positions.isEmpty()) return emptyList()
        val out = ArrayList<Int>()
        var start = positions[0]
        var end = start
        for (value in positions.drop(1)) {
            if (value - end <= tolerance) end = value else {
                out.add((start + end) / 2)
                start = value
                end = value
            }
        }
        out.add((start + end) / 2)
        return out
    }

    private fun contrastRules(
        luminance: IntArray,
        width: Int,
        height: Int,
        vertical: Boolean,
    ): Pair<List<Int>, BooleanArray> {
        val span = if (vertical) width else height
        val length = if (vertical) height else width
        val radius = (maxOf(width, height) / 300).coerceIn(2, 5)
        val step = if (vertical) 1 else width
        val evidence = BooleanArray(luminance.size)
        val scores = IntArray(span)
        val gap = maxOf(3, length / 75)
        for (position in radius until span - radius) {
            var last = -gap - 1
            var run = 0
            var longest = 0
            var coverage = 0
            for (i in 0 until length) {
                val pixel = if (vertical) i * width + position else position * width + i
                val before = maxOf(luminance[pixel - radius * step], luminance[pixel - (radius - 1) * step])
                val after = maxOf(luminance[pixel + radius * step], luminance[pixel + (radius - 1) * step])
                val contrast = minOf(before, after) - luminance[pixel]
                // A grid rail must be strong somewhere on the page. Within
                // an individual cell the same rule can be much fainter.
                evidence[pixel] = contrast >= 6
                if (contrast < 14) continue
                coverage++
                run = if (i - last <= gap) run + 1 else 1
                last = i
                longest = maxOf(longest, run)
            }
            if (coverage >= length / 3 && longest >= length / 4) scores[position] = coverage
        }
        val rails = mutableListOf<Int>()
        var last = -radius - 1
        for (position in scores.indices) {
            if (scores[position] == 0) continue
            if (position - last > radius) rails.add(position)
            else if (scores[position] > scores[rails.last()]) rails[rails.lastIndex] = position
            last = position
        }
        return rails to evidence
    }

    private fun buildCells(
        xs: List<Float>,
        ys: List<Float>,
        vertical: BooleanArray,
        horizontal: BooleanArray,
        width: Int,
        height: Int,
        warnings: MutableList<String>,
    ): List<GridCell> {
        val rows = ys.size - 1
        val cols = xs.size - 1
        if (rows < 2 || cols < 2 || rows > 80 || cols > 40 || rows * cols > 2400) return emptyList()
        // rightMerge[r][c] == no vertical rule between (r,c) and (r,c+1)
        val rightMerge = Array(rows) { BooleanArray(cols - 1) }
        val downMerge = Array(rows - 1) { BooleanArray(cols) }
        for (r in 0 until rows) {
            for (c in 0 until cols - 1) {
                rightMerge[r][c] = !verticalRulePresent(xs[c + 1], ys[r], ys[r + 1], vertical, width, height)
            }
        }
        for (r in 0 until rows - 1) {
            for (c in 0 until cols) {
                downMerge[r][c] = !horizontalRulePresent(ys[r + 1], xs[c], xs[c + 1], horizontal, width, height)
            }
        }
        val cells = MergedCellResolver.resolve(xs, ys, rightMerge, downMerge, warnings)
        return cells
    }

    private fun verticalRulePresent(x: Float, top: Float, bottom: Float, dark: BooleanArray, width: Int, height: Int): Boolean {
        val x0 = x.toInt()
        val y0 = (top + 2).toInt().coerceAtLeast(0)
        val y1 = (bottom - 2).toInt().coerceAtMost(height - 1)
        if (y1 <= y0) return true
        var hits = 0
        var total = 0
        var y = y0
        while (y <= y1) {
            var found = false
            for (dx in -2..2) {
                val px = (x0 + dx).coerceIn(0, width - 1)
                if (dark[y * width + px]) {
                    found = true
                    break
                }
            }
            if (found) hits++
            total++
            y += 2
        }
        return total > 0 && hits.toFloat() / total >= BOUNDARY_COVERAGE
    }

    private fun horizontalRulePresent(y: Float, left: Float, right: Float, dark: BooleanArray, width: Int, height: Int): Boolean {
        val y0 = y.toInt()
        val x0 = (left + 2).toInt().coerceAtLeast(0)
        val x1 = (right - 2).toInt().coerceAtMost(width - 1)
        if (x1 <= x0) return true
        var hits = 0
        var total = 0
        var x = x0
        while (x <= x1) {
            var found = false
            for (dy in -2..2) {
                val py = (y0 + dy).coerceIn(0, height - 1)
                if (dark[py * width + x]) {
                    found = true
                    break
                }
            }
            if (found) hits++
            total++
            x += 2
        }
        return total > 0 && hits.toFloat() / total >= BOUNDARY_COVERAGE
    }

    // A screenshot may omit its exterior rules. Only extend the grid where
    // OCR proves text exists outside it; do not fill arbitrary page margins.
    private fun extendOuter(lines: List<Float>, tokens: List<OcrBounds>, size: Int, horizontal: Boolean): List<Float> {
        if (lines.size < 2 || tokens.isEmpty()) return lines
        val first = lines.first()
        val last = lines.last()
        val low = tokens.filter { (if (horizontal) it.centerX else it.centerY) < first - 5f }
        val high = tokens.filter { (if (horizontal) it.centerX else it.centerY) > last + 5f }
        val result = lines.toMutableList()
        if (low.size >= 2) {
            val edge = (low.minOf { if (horizontal) it.left else it.top } - 5f).coerceAtLeast(0f)
            if (first - edge >= 12f) result.add(0, edge)
        }
        if (high.size >= 2) {
            val edge = (high.maxOf { if (horizontal) it.right else it.bottom } + 5f).coerceAtMost(size - 1f)
            if (edge - last >= 12f) result.add(edge)
        }
        return result
    }

    private fun borderlessAnchors(tokens: List<OcrBounds>, width: Int, height: Int): Pair<List<Float>, List<Float>>? {
        if (tokens.size < 4) return null
        val lefts = tokens.map { it.left }
        val rights = tokens.map { it.right }
        val tops = tokens.map { it.top }
        val bottoms = tokens.map { it.bottom }
        val xs = clusterValues(lefts + rights, tolerance = 6f).ifEmpty { return null }
        val ys = clusterValues(tops + bottoms, tolerance = 5f).ifEmpty { return null }
        if (xs.size < 3 || ys.size < 3 || xs.size > 41 || ys.size > 81 || (xs.size - 1) * (ys.size - 1) > 2400) return null
        return xs to ys
    }

    private fun clusterValues(values: List<Float>, tolerance: Float): List<Float> {
        if (values.isEmpty()) return emptyList()
        val sorted = values.sorted()
        val out = ArrayList<Float>()
        var start = sorted.first()
        var end = start
        for (value in sorted.drop(1)) {
            if (value - end <= tolerance) end = value else {
                out.add((start + end) / 2f)
                start = value
                end = value
            }
        }
        out.add((start + end) / 2f)
        return out.distinct()
    }

    internal fun plainCells(xs: List<Float>, ys: List<Float>): List<GridCell> = buildPlainCells(xs, ys)

    private fun buildPlainCells(xs: List<Float>, ys: List<Float>): List<GridCell> {
        val cells = ArrayList<GridCell>()
        for (r in 0 until ys.size - 1) {
            for (c in 0 until xs.size - 1) {
                cells.add(
                    GridCell(
                        id = "c${r}_$c",
                        row = r,
                        col = c,
                        rowSpan = 1,
                        colSpan = 1,
                        bounds = OcrBounds(xs[c], ys[r], xs[c + 1], ys[r + 1]),
                    ),
                )
            }
        }
        return cells
    }
}

/** Maximal-rectangle reconstruction from local merge evidence. */
internal object MergedCellResolver {
    fun resolve(
        xs: List<Float>,
        ys: List<Float>,
        rightMerge: Array<BooleanArray>,
        downMerge: Array<BooleanArray>,
        warnings: MutableList<String>,
    ): List<GridCell> {
        val rows = ys.size - 1
        val cols = xs.size - 1
        val assigned = Array(rows) { BooleanArray(cols) }
        val cells = ArrayList<GridCell>()

        fun hasNoInternalVerticalRule(r: Int, start: Int, endExclusive: Int): Boolean {
            for (c in start until endExclusive - 1) if (!rightMerge[r][c]) return false
            return true
        }
        fun canMergeDown(c0: Int, c1: Int, r: Int): Boolean {
            for (c in c0 until c1) if (!downMerge[r][c]) return false
            return true
        }

        for (r in 0 until rows) {
            for (c in 0 until cols) {
                if (assigned[r][c]) continue
                var span = 1
                while (c + span < cols && !assigned[r][c + span] && rightMerge[r][c + span - 1]) span++
                var height = 1
                while (r + height < rows) {
                    if ((c until c + span).any { assigned[r + height][it] }) break
                    if (!canMergeDown(c, c + span, r + height - 1)) break
                    if (!hasNoInternalVerticalRule(r + height, c, c + span)) break
                    height++
                }
                for (rr in r until r + height) for (cc in c until c + span) assigned[rr][cc] = true
                cells.add(
                    GridCell(
                        id = "c${r}_$c",
                        row = r,
                        col = c,
                        rowSpan = height,
                        colSpan = span,
                        bounds = OcrBounds(xs[c], ys[r], xs[c + span], ys[r + height]),
                    ),
                )
            }
        }
        return cells
    }
}
