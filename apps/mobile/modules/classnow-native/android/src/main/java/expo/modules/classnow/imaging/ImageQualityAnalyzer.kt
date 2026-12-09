package expo.modules.classnow.imaging


import kotlin.math.sqrt

/**
 * Cheap, deterministic readability assessment on the luminance plane.
 *
 * Sharpness is the normalized variance of the Laplacian, contrast the 5th..95th
 * luminance spread, resolution a scale proxy. The thresholds below are not
 * calibrated on labelled data, so they are used only to *warn* the user and to
 * request a targeted rescan, never to accept or reject an event on their own.
 */
internal data class ImageQuality(
    val sharpness: Float,
    val contrast: Float,
    val resolution: Float,
    val warnings: List<String>,
) {
    val score: Float get() = (sharpness * 0.5f + contrast * 0.3f + resolution * 0.2f).coerceIn(0f, 1f)
    val blurry: Boolean get() = sharpness < 0.22f
    val lowContrast: Boolean get() = contrast < 0.22f
}

internal object ImageQualityAnalyzer {
    fun analyze(luminance: IntArray, width: Int, height: Int): ImageQuality {
        if (width < 8 || height < 8) {
            return ImageQuality(0f, 0f, 0f, listOf("The image is too small to read."))
        }
        val histogram = IntArray(256)
        for (value in luminance) histogram[value.coerceIn(0, 255)]++
        val total = luminance.size
        fun percentile(fraction: Double): Int {
            var seen = 0
            val target = (total * fraction).toInt()
            for (value in 0..255) {
                seen += histogram[value]
                if (seen >= target) return value
            }
            return 255
        }
        val low = percentile(0.05)
        val high = percentile(0.95)
        val contrast = ((high - low) / 255f).coerceIn(0f, 1f)

        var sum = 0.0
        var sumSquares = 0.0
        var samples = 0
        for (y in 1 until height - 1) {
            val row = y * width
            for (x in 1 until width - 1) {
                val center = luminance[row + x]
                val laplacian = (4 * center - luminance[row + x - 1] - luminance[row + x + 1] - luminance[row - width + x] - luminance[row + width + x]).toDouble()
                sum += laplacian
                sumSquares += laplacian * laplacian
                samples++
            }
        }
        val mean = if (samples == 0) 0.0 else sum / samples
        val variance = if (samples == 0) 0.0 else (sumSquares / samples - mean * mean).coerceAtLeast(0.0)
        val sharpness = (sqrt(variance) / 420.0).toFloat().coerceIn(0f, 1f)
        val resolution = (minOf(width, height) / 700f).coerceIn(0f, 1f)

        val warnings = mutableListOf<String>()
        if (sharpness < 0.22f) warnings.add("The photo looks blurry, so some text may be misread.")
        if (contrast < 0.22f) warnings.add("The image has low contrast, which can hide thin text.")
        if (resolution < 0.45f) warnings.add("The timetable is small in this image; details may be lost.")
        if (high - low < 8) warnings.add("The image appears nearly uniform; check the crop.")
        return ImageQuality(sharpness, contrast, resolution, warnings)
    }
}
