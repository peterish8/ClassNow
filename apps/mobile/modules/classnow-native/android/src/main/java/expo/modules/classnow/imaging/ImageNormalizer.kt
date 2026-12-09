package expo.modules.classnow.imaging

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import expo.modules.classnow.ocr.OcrLimits
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** The image the user picked, in the orientation it is displayed. */
internal data class SourceImage(
    val width: Int,
    val height: Int,
    val exifRotation: Int,
    val perspectiveCorrected: Boolean,
    val deskewDegrees: Float,
)

internal data class NormalizedImage(
    val bitmap: Bitmap,
    val luminance: IntArray,
    val transform: ImageTransform,
    val source: SourceImage,
    val quality: ImageQuality,
    val warnings: List<String>,
) {
    val width: Int get() = bitmap.width
    val height: Int get() = bitmap.height

    fun sourcePoints(bounds: expo.modules.classnow.ocr.OcrBounds): List<expo.modules.classnow.ocr.OcrPoint> = listOf(
        transform.toSource(bounds.left, bounds.top),
        transform.toSource(bounds.right, bounds.top),
        transform.toSource(bounds.right, bounds.bottom),
        transform.toSource(bounds.left, bounds.bottom),
    )

    fun recycle() {
        if (!bitmap.isRecycled) bitmap.recycle()
    }
}

/**
 * Decoding and normalization: EXIF orientation, optional perspective
 * rectification, deskew, margin cropping and small-text upscaling.
 *
 * Both OCR and layout consume this single work image (no repeated bitmap copies
 * across the React Native bridge), and every coordinate can be mapped back to
 * the original picture through [transform].
 */
internal object ImageNormalizer {
    private const val MAX_DECODE_SIDE = 2400
    private const val MAX_UPSCALE_SIDE = 1800

    fun decodeOriented(context: Context, uri: String, maxSide: Int = MAX_DECODE_SIDE): Bitmap {
        val parsed = Uri.parse(uri)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        open(context, parsed).use { BitmapFactory.decodeStream(it, null, bounds) }
        require(bounds.outWidth > 0 && bounds.outHeight > 0) { "That file is not a readable image." }
        val sample = sampleSizeFor(max(bounds.outWidth, bounds.outHeight), maxSide)
        var decoded = open(context, parsed).use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply {
                inSampleSize = sample
                inPreferredConfig = Bitmap.Config.ARGB_8888
            })
        } ?: error("The image could not be decoded.")
        // The power-of-two sample may leave the image up to 2x the target; scale
        // the remainder precisely instead of throwing resolution away.
        val longSide = max(decoded.width, decoded.height)
        if (longSide > maxSide) {
            val factor = maxSide.toFloat() / longSide
            val scaled = Bitmap.createScaledBitmap(
                decoded,
                (decoded.width * factor).roundToInt().coerceAtLeast(1),
                (decoded.height * factor).roundToInt().coerceAtLeast(1),
                true,
            )
            if (scaled !== decoded) decoded.recycle()
            decoded = scaled
        }
        val oriented = applyOrientation(decoded, readOrientation(context, parsed))
        if (oriented !== decoded) decoded.recycle()
        return oriented
    }

    /** Oriented, downscaled JPEG as base64 (no line breaks), used only by the opt-in cloud reader. */
    fun encodeJpegBase64(context: Context, uri: String, maxSide: Int, quality: Int): String {
        val bitmap = decodeOriented(context, uri, maxSide)
        try {
            val out = java.io.ByteArrayOutputStream()
            check(bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)) { "The image could not be encoded." }
            return android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
        } finally {
            bitmap.recycle()
        }
    }

    /**
     * Largest power-of-two `inSampleSize` that keeps the long side at or above
     * [target] (so 4000px with target 2400 decodes at full size, then scales to
     * 2400, rather than being halved to 2000).
     */
    internal fun sampleSizeFor(longSide: Int, target: Int): Int {
        var sample = 1
        while (longSide / (sample * 2) >= target) sample *= 2
        return sample
    }

    fun prepare(context: Context, uri: String): NormalizedImage {
        val parsed = Uri.parse(uri)
        val warnings = mutableListOf<String>()
        val exifRotation = readOrientation(context, parsed)
        var bitmap = decodeOriented(context, uri, MAX_DECODE_SIDE)
        var transform = ImageTransform.IDENTITY
        val sourceWidth = bitmap.width
        val sourceHeight = bitmap.height

        var luminance = ImagePixels.luminance(bitmap)

        // Perspective: only when the table is clearly trapezoidal.
        val quad = PerspectiveCorrector.detect(bitmap, luminance)
        var perspectiveCorrected = false
        if (quad != null) {
            val rectified = PerspectiveCorrector.rectify(bitmap, quad)
            if (rectified != null) {
                val mapping = ImageTransform.rectifying(
                    quad.points,
                    rectified.width.toFloat(),
                    rectified.height.toFloat(),
                )
                if (mapping != null) {
                    transform = transform.then(mapping)
                    bitmap.recycle()
                    bitmap = rectified
                    luminance = ImagePixels.luminance(bitmap)
                    perspectiveCorrected = true
                    warnings.add("Straightened the table perspective.")
                }
            }
        }

        // Deskew: projection-profile estimate, applied only when it is real.
        var deskew = Deskew.estimate(luminance, bitmap.width, bitmap.height)
        if (kotlin.math.abs(deskew) < 0.6f) deskew = 0f
        if (deskew != 0f) {
            val rotated = rotate(bitmap, -deskew)
            val mapping = if (rotated == null) null else rotationTransform(bitmap, rotated, -deskew)
            if (rotated != null && mapping != null) {
                bitmap.recycle()
                bitmap = rotated
                transform = transform.then(mapping)
                luminance = ImagePixels.luminance(bitmap)
                warnings.add("Straightened a slight tilt (${"%.1f".format(deskew)}°).")
            } else {
                deskew = 0f
            }
        }

        // Crop the phone chrome / paper margin around the table.
        val table = TableBounds.detect(luminance, bitmap.width, bitmap.height)
        if (table != null) {
            val left = table[0].toInt()
            val top = table[1].toInt()
            val right = table[2].toInt()
            val bottom = table[3].toInt()
            if (right - left > 80 && bottom - top > 60 && (right - left < bitmap.width - 4 || bottom - top < bitmap.height - 4)) {
                val cropped = Bitmap.createBitmap(bitmap, left, top, right - left, bottom - top)
                bitmap.recycle()
                bitmap = cropped
                transform = transform.then(ImageTransform.translation(-left.toFloat(), -top.toFloat()))
                luminance = ImagePixels.luminance(bitmap)
            }
        }

        // Measure quality on real pixels, before any interpolated upscale (a
        // bilinear 2x enlargement lowers the Laplacian variance and falsely
        // reports a sharp photo as blurry).
        val quality = ImageQualityAnalyzer.analyze(luminance, bitmap.width, bitmap.height)

        // Upscale tiny tables so the recognizer keeps character resolution.
        val longest = max(bitmap.width, bitmap.height)
        if (longest < MAX_UPSCALE_SIDE) {
            val factor = min(2.0f, MAX_UPSCALE_SIDE.toFloat() / longest)
            if (factor > 1.15f) {
                val width = (bitmap.width * factor).roundToInt()
                val height = (bitmap.height * factor).roundToInt()
                val scaled = Bitmap.createScaledBitmap(bitmap, width, height, true)
                bitmap.recycle()
                bitmap = scaled
                transform = transform.then(ImageTransform.scale(factor, factor))
                luminance = ImagePixels.luminance(bitmap)
            }
        }

        if (max(bitmap.width, bitmap.height) > OcrLimits.MAX_INPUT_SIDE) {
            val factor = OcrLimits.MAX_INPUT_SIDE.toFloat() / max(bitmap.width, bitmap.height)
            val scaled = Bitmap.createScaledBitmap(bitmap, (bitmap.width * factor).roundToInt(), (bitmap.height * factor).roundToInt(), true)
            bitmap.recycle()
            bitmap = scaled
            transform = transform.then(ImageTransform.scale(factor, factor))
            luminance = ImagePixels.luminance(bitmap)
        }

        warnings.addAll(quality.warnings)
        return NormalizedImage(
            bitmap = bitmap,
            luminance = luminance,
            transform = transform,
            source = SourceImage(sourceWidth, sourceHeight, exifRotation, perspectiveCorrected, deskew),
            quality = quality,
            warnings = warnings.distinct(),
        )
    }

    private fun open(context: Context, uri: Uri) =
        context.contentResolver.openInputStream(uri) ?: error("The selected image can no longer be opened.")

    private fun readOrientation(context: Context, uri: Uri): Int = try {
        open(context, uri).use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
    } catch (_: Throwable) {
        ExifInterface.ORIENTATION_NORMAL
    }

    private fun applyOrientation(source: Bitmap, orientation: Int): Bitmap {
        val degrees = when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90
            ExifInterface.ORIENTATION_ROTATE_180 -> 180
            ExifInterface.ORIENTATION_ROTATE_270 -> 270
            else -> 0
        }
        val flip = orientation == ExifInterface.ORIENTATION_FLIP_HORIZONTAL || orientation == ExifInterface.ORIENTATION_FLIP_VERTICAL
        if (degrees == 0 && !flip) return source
        val matrix = Matrix()
        if (flip) matrix.postScale(-1f, 1f)
        if (degrees != 0) matrix.postRotate(degrees.toFloat())
        return try {
            Bitmap.createBitmap(source, 0, 0, source.width, source.height, matrix, true)
        } catch (_: Throwable) {
            source
        }
    }

    private fun rotate(source: Bitmap, degrees: Float): Bitmap? = try {
        Bitmap.createBitmap(source, 0, 0, source.width, source.height, Matrix().apply { postRotate(degrees) }, true)
    } catch (_: Throwable) {
        null
    }

    private fun rotationTransform(before: Bitmap, after: Bitmap, degrees: Float): ImageTransform? {
        if (after === before) return null
        val centreX = before.width / 2f
        val centreY = before.height / 2f
        return ImageTransform.rotation(degrees, centreX, centreY)
            .then(ImageTransform.translation(after.width / 2f - centreX, after.height / 2f - centreY))
    }
}

/** Table extent detection, used to crop phone chrome and paper margins. */
internal object TableBounds {
    fun detect(luminance: IntArray, width: Int, height: Int): FloatArray? {
        if (width < 40 || height < 40) return null
        val background = borderMedian(luminance, width, height)
        val threshold = 26
        val rowHits = IntArray(height)
        val columnHits = IntArray(width)
        val step = if (width * height > 1_500_000) 2 else 1
        var y = 0
        while (y < height) {
            val row = y * width
            var x = 0
            while (x < width) {
                if (kotlin.math.abs(luminance[row + x] - background) > threshold) {
                    rowHits[y]++
                    columnHits[x]++
                }
                x += step
            }
            y += step
        }
        val minRow = max(1, (width / step) / 200)
        val minColumn = max(1, (height / step) / 200)
        var top = -1
        var bottom = -1
        for (i in 0 until height) if (rowHits[i] >= minRow) { top = i; break }
        for (i in height - 1 downTo 0) if (rowHits[i] >= minRow) { bottom = i; break }
        var left = -1
        var right = -1
        for (i in 0 until width) if (columnHits[i] >= minColumn) { left = i; break }
        for (i in width - 1 downTo 0) if (columnHits[i] >= minColumn) { right = i; break }
        if (top < 0 || left < 0 || bottom <= top || right <= left) return null
        val margin = 4
        return floatArrayOf(
            (left - margin).coerceAtLeast(0).toFloat(),
            (top - margin).coerceAtLeast(0).toFloat(),
            (right + margin).coerceAtMost(width - 1).toFloat(),
            (bottom + margin).coerceAtMost(height - 1).toFloat(),
        )
    }

    private fun borderMedian(luminance: IntArray, width: Int, height: Int): Int {
        val histogram = IntArray(256)
        var count = 0
        for (x in 0 until width) {
            histogram[luminance[x]]++
            histogram[luminance[(height - 1) * width + x]]++
            count += 2
        }
        var seen = 0
        for (value in 0..255) {
            seen += histogram[value]
            if (seen >= count / 2) return value
        }
        return 255
    }
}

/** Skew estimation through a projection profile over dark pixels. */
internal object Deskew {
    fun estimate(luminance: IntArray, width: Int, height: Int): Float {
        if (width < 120 || height < 80) return 0f
        val threshold = ImagePixels.otsu(luminance)
        val points = ArrayList<Int>(width * height / 8)
        val step = if (width * height > 2_000_000) 2 else 1
        var y = 0
        while (y < height) {
            val row = y * width
            var x = 0
            while (x < width) {
                val value = luminance[row + x]
                if (value <= threshold && value < 110) points.add((y shl 16) or x)
                x += step
            }
            y += step
        }
        if (points.size < 400) return 0f
        var bestAngle = 0f
        var bestScore = -1.0
        var angle = -4f
        while (angle <= 4f + 1e-4f) {
            val radians = Math.toRadians(angle.toDouble())
            val sin = kotlin.math.sin(radians)
            val cos = kotlin.math.cos(radians)
            val profile = IntArray(height)
            for (packed in points) {
                val py = packed shr 16
                val px = packed and 0xFFFF
                val projected = (px * sin + py * cos).roundToInt()
                if (projected in 0 until height) profile[projected]++
            }
            var score = 0.0
            for (value in profile) score += value.toDouble() * value.toDouble()
            if (score > bestScore) {
                bestScore = score
                bestAngle = angle
            }
            angle += 0.5f
        }
        return bestAngle
    }
}
