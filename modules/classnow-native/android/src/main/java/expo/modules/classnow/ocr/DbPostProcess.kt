package expo.modules.classnow.ocr

import kotlin.math.max

/**
 * DB post-processing without OpenCV.
 *
 * The reference implementation thresholds the probability map, finds contours,
 * takes the minimum-area rectangle of each, scores it and expands it
 * (`unclip_ratio`). Timetable text is axis-aligned after normalisation, so this
 * port uses 8-connected component extraction plus an axis-aligned box whose
 * expansion equals pyclipper's offset for a rectangle:
 *
 *     distance = area * unclipRatio / perimeter
 *
 * which is exactly how PaddleOCR grows a rectangular DB region.
 */
internal object DbPostProcess {
    private const val MIN_SIZE_BEFORE_UNCLIP = 3f
    private const val MIN_SIZE_AFTER_UNCLIP = 5f

    data class Detection(val bounds: OcrBounds, val score: Float)

    fun process(
        probability: FloatArray,
        height: Int,
        width: Int,
        threshold: Float,
        boxThreshold: Float,
        unclipRatio: Float,
        originalWidth: Int,
        originalHeight: Int,
        maxCandidates: Int = 3000,
    ): List<Detection> {
        require(probability.size == height * width) { "Detection output does not match its shape." }
        val labels = IntArray(height * width)
        val stack = IntArray(height * width)
        val results = ArrayList<Detection>(64)
        val scaleX = originalWidth.toFloat() / width
        val scaleY = originalHeight.toFloat() / height
        var nextLabel = 0

        for (start in probability.indices) {
            if (labels[start] != 0 || probability[start] < threshold) continue
            nextLabel++
            if (nextLabel > maxCandidates) break
            var top = 0
            stack[top++] = start
            labels[start] = nextLabel
            var minX = width
            var maxX = -1
            var minY = height
            var maxY = -1
            var sum = 0.0
            var count = 0
            while (top > 0) {
                val index = stack[--top]
                val y = index / width
                val x = index - y * width
                if (x < minX) minX = x
                if (x > maxX) maxX = x
                if (y < minY) minY = y
                if (y > maxY) maxY = y
                sum += probability[index]
                count++
                val y0 = max(y - 1, 0)
                val y1 = minOf(y + 1, height - 1)
                val x0 = max(x - 1, 0)
                val x1 = minOf(x + 1, width - 1)
                for (ny in y0..y1) {
                    val row = ny * width
                    for (nx in x0..x1) {
                        val next = row + nx
                        if (labels[next] == 0 && probability[next] >= threshold) {
                            labels[next] = nextLabel
                            stack[top++] = next
                        }
                    }
                }
            }
            if (count == 0) continue

            val boxWidth = (maxX - minX + 1).toFloat()
            val boxHeight = (maxY - minY + 1).toFloat()
            if (minOf(boxWidth, boxHeight) < MIN_SIZE_BEFORE_UNCLIP) continue
            val score = (sum / count).toFloat()
            if (score < boxThreshold) continue

            val area = boxWidth * boxHeight
            val perimeter = 2f * (boxWidth + boxHeight)
            val distance = if (perimeter <= 0f) 0f else area * unclipRatio / perimeter
            val grownWidth = boxWidth + 2f * distance
            val grownHeight = boxHeight + 2f * distance
            if (minOf(grownWidth, grownHeight) < MIN_SIZE_AFTER_UNCLIP) continue

            val left = ((minX - distance).coerceAtLeast(0f)) * scaleX
            val topPx = ((minY - distance).coerceAtLeast(0f)) * scaleY
            val right = ((maxX + 1 + distance).coerceAtMost(width.toFloat())) * scaleX
            val bottom = ((maxY + 1 + distance).coerceAtMost(height.toFloat())) * scaleY
            if (right - left <= 3f || bottom - topPx <= 3f) continue
            results.add(Detection(OcrBounds(left, topPx, right, bottom), score))
        }
        return results.sortedWith(compareBy({ (it.bounds.top / 8).toInt() }, { it.bounds.left }))
    }
}
