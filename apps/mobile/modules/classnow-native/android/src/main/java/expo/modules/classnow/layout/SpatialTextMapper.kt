package expo.modules.classnow.layout

import expo.modules.classnow.ocr.OcrBounds
import expo.modules.classnow.ocr.OcrToken

/**
 * Assigns recognized text to physical cells by geometric overlap.
 *
 * A token belongs to the cell it overlaps most, so text that straddles a thin
 * rule still lands somewhere sensible. When a token leaves its cell the result
 * carries a lower geometry confidence and a warning instead of silently moving
 * the text.
 */
internal object SpatialTextMapper {
    data class Assignment(val cellId: String, val tokens: List<OcrToken>, val geometryConfidence: Float, val crossBoundary: Boolean)

    fun assign(cells: List<GridCell>, tokens: List<OcrToken>): Map<String, Assignment> {
        val buckets = cells.associate { it.id to mutableListOf<OcrToken>() }
        val confidences = HashMap<String, MutableList<Float>>()
        val crossing = HashMap<String, Boolean>()

        for (token in tokens) {
            var best: GridCell? = null
            var bestOverlap = 0f
            for (cell in cells) {
                val overlap = token.box.intersectX(cell.bounds) * token.box.intersectY(cell.bounds)
                if (overlap > bestOverlap) {
                    bestOverlap = overlap
                    best = cell
                }
            }
            val target = best ?: continue
            buckets.getValue(target.id).add(token)
            val covered = if (token.box.area <= 0f) 0f else bestOverlap / token.box.area
            confidences.getOrPut(target.id) { mutableListOf() }.add(covered.coerceIn(0f, 1f))
            if (covered < 0.72f) crossing[target.id] = true
        }

        return buckets.mapValues { (id, list) ->
            val values = confidences[id] ?: emptyList()
            Assignment(
                cellId = id,
                tokens = list.sortedWith(compareBy({ it.box.top }, { it.box.left })),
                geometryConfidence = if (values.isEmpty()) 1f else values.average().toFloat().coerceIn(0f, 1f),
                crossBoundary = crossing[id] == true,
            )
        }
    }

    /**
     * Turns a cell's tokens into lines: tokens whose vertical extents overlap are
     * the same visual line, separate lines stay separate so embedded faculty
     * names like `English Comms` / `(Arshina Ma'am)` can be told apart.
     */
    fun lines(tokens: List<OcrToken>): List<String> {
        if (tokens.isEmpty()) return emptyList()
        val groups = mutableListOf<MutableList<OcrToken>>()
        for (token in tokens.sortedBy { it.box.top }) {
            val group = groups.lastOrNull()
            if (group != null) {
                val last = group.last()
                val overlap = token.box.intersectY(last.box)
                val minHeight = minOf(token.box.height, last.box.height)
                if (minHeight > 0f && overlap / minHeight >= 0.45f) {
                    group.add(token)
                    continue
                }
            }
            groups.add(mutableListOf(token))
        }
        return groups.map { group ->
            group.sortedBy { it.box.left }.joinToString(" ") { it.text.trim() }.replace(Regex("\\s+"), " ").trim()
        }.filter { it.isNotEmpty() }
    }

    /** Length-weighted recognition confidence for a cell. */
    fun confidence(tokens: List<OcrToken>): Float {
        if (tokens.isEmpty()) return 1f
        var weighted = 0f
        var length = 0
        for (token in tokens) {
            val trimmed = token.text.trim()
            if (trimmed.isEmpty()) continue
            weighted += token.confidence * trimmed.length
            length += trimmed.length
        }
        return if (length == 0) 0f else (weighted / length).coerceIn(0f, 1f)
    }

    fun unionOf(tokens: List<OcrToken>): OcrBounds? {
        if (tokens.isEmpty()) return null
        return tokens.drop(1).fold(tokens.first().box) { acc, token -> acc.union(token.box) }
    }
}
