package expo.modules.classnow.imaging

import expo.modules.classnow.ocr.OcrPoint

/**
 * 3x3 projective mapping (row-major) between source-image pixels and the
 * normalized work-image pixels used for OCR and layout.
 *
 * Keeping the mapping means every extracted cell can point back at the exact
 * place in the original image the user picked, without shipping bitmaps across
 * the React Native bridge.
 */
internal class ImageTransform(private val m: FloatArray) {
    init {
        require(m.size == 9) { "Transform must be a 3x3 matrix." }
    }

    fun toWork(x: Float, y: Float): OcrPoint {
        val denominator = m[6] * x + m[7] * y + m[8]
        if (denominator == 0f) return OcrPoint(0f, 0f)
        return OcrPoint(
            (m[0] * x + m[1] * y + m[2]) / denominator,
            (m[3] * x + m[4] * y + m[5]) / denominator,
        )
    }

    /** Work-image point back to source-image pixels, for source highlighting. */
    fun toSource(x: Float, y: Float): OcrPoint = inverse().toWork(x, y)

    fun inverse(): ImageTransform {
        val a = m[0]; val b = m[1]; val c = m[2]
        val d = m[3]; val e = m[4]; val f = m[5]
        val g = m[6]; val h = m[7]; val i = m[8]
        val det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
        require(det != 0f) { "Image transform is not invertible." }
        val inv = 1f / det
        return ImageTransform(
            floatArrayOf(
                (e * i - f * h) * inv, (c * h - b * i) * inv, (b * f - c * e) * inv,
                (f * g - d * i) * inv, (a * i - c * g) * inv, (c * d - a * f) * inv,
                (d * h - e * g) * inv, (b * g - a * h) * inv, (a * e - b * d) * inv,
            ),
        )
    }

    fun then(next: ImageTransform): ImageTransform {
        val result = FloatArray(9)
        for (row in 0 until 3) {
            for (column in 0 until 3) {
                var sum = 0f
                for (k in 0 until 3) sum += next.m[row * 3 + k] * m[k * 3 + column]
                result[row * 3 + column] = sum
            }
        }
        return ImageTransform(result)
    }

    companion object {
        val IDENTITY = ImageTransform(floatArrayOf(1f, 0f, 0f, 0f, 1f, 0f, 0f, 0f, 1f))

        fun translation(dx: Float, dy: Float) = ImageTransform(floatArrayOf(1f, 0f, dx, 0f, 1f, dy, 0f, 0f, 1f))

        fun scale(sx: Float, sy: Float) = ImageTransform(floatArrayOf(sx, 0f, 0f, 0f, sy, 0f, 0f, 0f, 1f))

        /** Rotation about [centerX], [centerY] by [degrees]. */
        fun rotation(degrees: Float, centerX: Float, centerY: Float): ImageTransform {
            val radians = Math.toRadians(degrees.toDouble())
            val cos = Math.cos(radians).toFloat()
            val sin = Math.sin(radians).toFloat()
            return ImageTransform(
                floatArrayOf(
                    cos, -sin, centerX - cos * centerX + sin * centerY,
                    sin, cos, centerY - sin * centerX - cos * centerY,
                    0f, 0f, 1f,
                ),
            )
        }

        /**
         * Homography taking the four source corners (top-left, top-right,
         * bottom-right, bottom-left) onto the axis-aligned rectangle
         * `(0,0)..(width,height)`.
         */
        fun rectifying(quad: List<OcrPoint>, width: Float, height: Float): ImageTransform? {
            if (quad.size != 4 || width <= 0f || height <= 0f) return null
            val dst = listOf(
                OcrPoint(0f, 0f), OcrPoint(width, 0f), OcrPoint(width, height), OcrPoint(0f, height),
            )
            return homography(quad, dst)
        }

        /** Direct linear transform from four point correspondences. */
        fun homography(source: List<OcrPoint>, destination: List<OcrPoint>): ImageTransform? {
            if (source.size != 4 || destination.size != 4) return null
            val a = Array(8) { DoubleArray(9) }
            for (i in 0 until 4) {
                val x = source[i].x.toDouble()
                val y = source[i].y.toDouble()
                val u = destination[i].x.toDouble()
                val v = destination[i].y.toDouble()
                a[i * 2] = doubleArrayOf(x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y, u)
                a[i * 2 + 1] = doubleArrayOf(0.0, 0.0, 0.0, x, y, 1.0, -v * x, -v * y, v)
            }
            for (column in 0 until 8) {
                var pivot = column
                for (row in column + 1 until 8) if (kotlin.math.abs(a[row][column]) > kotlin.math.abs(a[pivot][column])) pivot = row
                if (kotlin.math.abs(a[pivot][column]) < 1e-9) return null
                val swap = a[column]; a[column] = a[pivot]; a[pivot] = swap
                val divisor = a[column][column]
                for (k in column..8) a[column][k] /= divisor
                for (row in 0 until 8) {
                    if (row == column) continue
                    val factor = a[row][column]
                    if (factor == 0.0) continue
                    for (k in column..8) a[row][k] -= factor * a[column][k]
                }
            }
            val values = DoubleArray(8) { a[it][8] }
            if (values.any { !it.isFinite() }) return null
            return ImageTransform(
                floatArrayOf(
                    values[0].toFloat(), values[1].toFloat(), values[2].toFloat(),
                    values[3].toFloat(), values[4].toFloat(), values[5].toFloat(),
                    values[6].toFloat(), values[7].toFloat(), 1f,
                ),
            )
        }
    }
}
