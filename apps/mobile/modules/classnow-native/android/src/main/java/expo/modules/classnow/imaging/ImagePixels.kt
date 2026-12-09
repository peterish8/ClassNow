package expo.modules.classnow.imaging

import android.graphics.Bitmap

internal object ImagePixels {
    /** Rec. 601 luminance plane, one byte-equivalent int per pixel. */
    fun luminance(bitmap: Bitmap): IntArray {
        val width = bitmap.width
        val height = bitmap.height
        val pixels = IntArray(width * height)
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
        val out = IntArray(pixels.size)
        for (i in pixels.indices) {
            val color = pixels[i]
            val r = color shr 16 and 0xFF
            val g = color shr 8 and 0xFF
            val b = color and 0xFF
            out[i] = (r * 299 + g * 587 + b * 114) / 1000
        }
        return out
    }

    /** Mid-grey threshold from Otsu's method, used for grid analysis only. */
    fun otsu(luminance: IntArray): Int {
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

    /** Coloured (non-grey) pixel share, used to spot coloured cell fills. */
    fun colorSaturation(color: Int): Int {
        val r = color shr 16 and 0xFF
        val g = color shr 8 and 0xFF
        val b = color and 0xFF
        return maxOf(r, g, b) - minOf(r, g, b)
    }
}
