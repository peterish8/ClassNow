package expo.modules.classnow.ocr

import android.graphics.Bitmap
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * DB text-detection input preparation, mirroring PaddleOCR's
 * `DetResizeForTest` + `NormalizeImage` used by the official Android sample:
 * shortest side at least 64, longest side capped, sides rounded to a multiple of
 * 32, BGR channels normalized with the ImageNet mean/std.
 */
internal object DetPreprocess {
    private const val LIMIT_SIDE = 64
    private const val MAX_SIDE = 4000
    private val MEAN = floatArrayOf(0.485f, 0.456f, 0.406f)
    private val STD = floatArrayOf(0.229f, 0.224f, 0.225f)

    data class Prepared(val data: FloatArray, val width: Int, val height: Int, val scaleX: Float, val scaleY: Float)

    fun prepare(source: Bitmap): Prepared {
        val sourceWidth = source.width
        val sourceHeight = source.height
        require(sourceWidth > 0 && sourceHeight > 0) { "Empty OCR input." }
        var ratio = 1.0
        val shortSide = min(sourceWidth, sourceHeight)
        if (shortSide < LIMIT_SIDE) ratio = LIMIT_SIDE.toDouble() / shortSide
        var width = (sourceWidth * ratio).toInt()
        var height = (sourceHeight * ratio).toInt()
        if (max(width, height) > MAX_SIDE) {
            val shrink = MAX_SIDE.toDouble() / max(width, height)
            width = (width * shrink).toInt()
            height = (height * shrink).toInt()
        }
        width = max((width / 32.0).roundToInt() * 32, 32)
        height = max((height / 32.0).roundToInt() * 32, 32)

        val scaled = if (width == sourceWidth && height == sourceHeight) source else Bitmap.createScaledBitmap(source, width, height, true)
        try {
            val pixels = IntArray(width * height)
            scaled.getPixels(pixels, 0, width, 0, 0, width, height)
            val plane = width * height
            val data = FloatArray(3 * plane)
            for (i in 0 until plane) {
                val color = pixels[i]
                // Bitmap pixels are ARGB; the detector was trained through a BGR mat in the
                // reference implementation, so channel 0 receives blue.
                val blue = (color and 0xFF) / 255f
                val green = (color shr 8 and 0xFF) / 255f
                val red = (color shr 16 and 0xFF) / 255f
                data[i] = (blue - MEAN[0]) / STD[0]
                data[plane + i] = (green - MEAN[1]) / STD[1]
                data[2 * plane + i] = (red - MEAN[2]) / STD[2]
            }
            return Prepared(data, width, height, sourceWidth.toFloat() / width, sourceHeight.toFloat() / height)
        } finally {
            if (scaled !== source) scaled.recycle()
        }
    }
}
