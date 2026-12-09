package expo.modules.classnow.imaging

import android.graphics.Bitmap
import expo.modules.classnow.ocr.OcrPoint
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * Table-corner detection and perspective rectification for camera photographs.
 *
 * The four extreme points of the table's content mask give a quad. A quad is
 * only rectified when it is clearly trapezoidal (a few degrees of convergence
 * and an area close to its bounding box) and when the gain is real: screenshots
 * and flatbed scans are left untouched, so their coordinates never move.
 */
internal object PerspectiveCorrector {
    private const val MIN_CONVERGENCE_DEGREES = 1.5f
    private const val MAX_CONVERGENCE_DEGREES = 22f

    data class Quad(val points: List<OcrPoint>) {
        val width: Float get() = ((hypot(points[1].x - points[0].x, points[1].y - points[0].y) + hypot(points[2].x - points[3].x, points[2].y - points[3].y)) / 2f)
        val height: Float get() = ((hypot(points[3].x - points[0].x, points[3].y - points[0].y) + hypot(points[2].x - points[1].x, points[2].y - points[1].y)) / 2f)
    }

    /** Returns a rectifying quad only when the table is visibly skewed. */
    fun detect(bitmap: Bitmap, luminance: IntArray): Quad? {
        val width = bitmap.width
        val height = bitmap.height
        if (width < 120 || height < 120) return null
        val threshold = (ImagePixels.otsu(luminance) + 12).coerceIn(40, 235)
        var minSum = Float.MAX_VALUE
        var maxSum = -Float.MAX_VALUE
        var minDiff = Float.MAX_VALUE
        var maxDiff = -Float.MAX_VALUE
        var tl = OcrPoint(0f, 0f); var br = OcrPoint(0f, 0f); var tr = OcrPoint(0f, 0f); var bl = OcrPoint(0f, 0f)
        var count = 0
        val step = if (width * height > 3_000_000) 2 else 1
        var y = 0
        while (y < height) {
            val row = y * width
            var x = 0
            while (x < width) {
                val value = luminance[row + x]
                if (value < threshold) {
                    count++
                    val sum = x + y.toFloat()
                    val diff = x - y.toFloat()
                    if (sum < minSum) { minSum = sum; tl = OcrPoint(x.toFloat(), y.toFloat()) }
                    if (sum > maxSum) { maxSum = sum; br = OcrPoint(x.toFloat(), y.toFloat()) }
                    if (diff > maxDiff) { maxDiff = diff; tr = OcrPoint(x.toFloat(), y.toFloat()) }
                    if (diff < minDiff) { minDiff = diff; bl = OcrPoint(x.toFloat(), y.toFloat()) }
                }
                x += step
            }
            y += step
        }
        if (count < (width * height) / 400) return null

        val quad = Quad(listOf(tl, tr, br, bl))
        val boxWidth = maxOf(tl.x, tr.x, br.x, bl.x) - minOf(tl.x, tr.x, br.x, bl.x)
        val boxHeight = maxOf(tl.y, tr.y, br.y, bl.y) - minOf(tl.y, tr.y, br.y, bl.y)
        if (boxWidth < 80 || boxHeight < 80) return null
        val area = quad.width * quad.height
        val fill = area / (boxWidth * boxHeight)
        if (fill < 0.82f || fill > 0.995f) return null

        val topAngle = atan2(tr.y - tl.y, tr.x - tl.x) * 180f / Math.PI.toFloat()
        val leftAngle = atan2(bl.y - tl.y, bl.x - tl.x) * 180f / Math.PI.toFloat()
        val convergence = maxOf(abs(topAngle), abs(leftAngle - 90f))
        if (convergence < MIN_CONVERGENCE_DEGREES || convergence > MAX_CONVERGENCE_DEGREES) return null
        return quad
    }

    /** Bilinear warp of [quad] into an axis-aligned bitmap. */
    fun rectify(bitmap: Bitmap, quad: Quad): Bitmap? {
        val targetWidth = quad.width.roundToInt().coerceAtLeast(1)
        val targetHeight = quad.height.roundToInt().coerceAtLeast(1)
        if (targetWidth > 4000 || targetHeight > 4000) return null
        val forward = ImageTransform.rectifying(quad.points, targetWidth.toFloat(), targetHeight.toFloat()) ?: return null
        val inverse = try {
            forward.inverse()
        } catch (_: Throwable) {
            return null
        }
        val sourceWidth = bitmap.width
        val sourceHeight = bitmap.height
        val source = IntArray(sourceWidth * sourceHeight)
        bitmap.getPixels(source, 0, sourceWidth, 0, 0, sourceWidth, sourceHeight)
        val output = IntArray(targetWidth * targetHeight)
        for (y in 0 until targetHeight) {
            for (x in 0 until targetWidth) {
                val point = inverse.toWork(x + 0.5f, y + 0.5f)
                output[y * targetWidth + x] = sampleBilinear(source, sourceWidth, sourceHeight, point.x, point.y)
            }
        }
        return Bitmap.createBitmap(output, targetWidth, targetHeight, Bitmap.Config.ARGB_8888)
    }

    private fun sampleBilinear(pixels: IntArray, width: Int, height: Int, x: Float, y: Float): Int {
        val clampedX = x.coerceIn(0f, (width - 1).toFloat())
        val clampedY = y.coerceIn(0f, (height - 1).toFloat())
        val x0 = clampedX.toInt()
        val y0 = clampedY.toInt()
        val x1 = minOf(x0 + 1, width - 1)
        val y1 = minOf(y0 + 1, height - 1)
        val fx = clampedX - x0
        val fy = clampedY - y0
        val c00 = pixels[y0 * width + x0]
        val c10 = pixels[y0 * width + x1]
        val c01 = pixels[y1 * width + x0]
        val c11 = pixels[y1 * width + x1]
        var result = 0xFF shl 24
        for (shift in intArrayOf(16, 8, 0)) {
            val p00 = c00 shr shift and 0xFF
            val p10 = c10 shr shift and 0xFF
            val p01 = c01 shr shift and 0xFF
            val p11 = c11 shr shift and 0xFF
            val top = p00 + (p10 - p00) * fx
            val bottom = p01 + (p11 - p01) * fx
            val value = (top + (bottom - top) * fy).roundToInt().coerceIn(0, 255)
            result = result or (value shl shift)
        }
        return result
    }
}
