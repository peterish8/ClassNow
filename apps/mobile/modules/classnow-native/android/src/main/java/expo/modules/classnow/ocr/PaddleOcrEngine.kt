package expo.modules.classnow.ocr

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OnnxValue
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.os.SystemClock
import java.nio.FloatBuffer
import kotlin.math.ceil
import kotlin.math.max

/**
 * PP-OCRv6 (tiny by default) detection + recognition through ONNX Runtime.
 *
 * Fully offline: the two ONNX graphs and the character dictionary are APK assets.
 * Sessions and the decoded dictionary are created once and reused for every scan
 * (cold start is reported separately from per-scan latency).
 */
internal class PaddleOcrEngine(context: Context) : OcrEngine {
    private val appContext = context.applicationContext
    private val model = OcrModelInfo.read(appContext)
    private val lock = Any()
    private var runtime: Model? = null
    private var coldStartMs = 0L

    override val id: String = model.engine

    private class Model(
        val environment: OrtEnvironment,
        val detection: OrtSession,
        val recognition: OrtSession,
        val detectionInput: String,
        val recognitionInput: String,
        val dictionary: List<String>,
    ) : AutoCloseable {
        override fun close() {
            runCatching { detection.close() }
            runCatching { recognition.close() }
        }
    }

    override fun recognize(bitmap: Bitmap): OcrDocument = synchronized(lock) {
        require(bitmap.width > 0 && bitmap.height > 0) { "The selected image is empty." }
        val started = SystemClock.elapsedRealtime()
        val active = runtime ?: load().also { runtime = it }
        val warnings = mutableListOf<String>()

        val preprocessStarted = SystemClock.elapsedRealtime()
        val prepared = DetPreprocess.prepare(bitmap)
        val preprocessMs = SystemClock.elapsedRealtime() - preprocessStarted

        val detectionStarted = SystemClock.elapsedRealtime()
        val detections = runDetection(active, prepared, bitmap.width, bitmap.height)
        val detectionMs = SystemClock.elapsedRealtime() - detectionStarted
        if (detections.isEmpty()) {
            warnings.add("No text was detected in this image.")
        }

        val recognitionStarted = SystemClock.elapsedRealtime()
        val tokens = recognizeAll(active, bitmap, detections, warnings)
        val recognitionMs = SystemClock.elapsedRealtime() - recognitionStarted

        OcrDocument(
            engineId = id,
            width = bitmap.width,
            height = bitmap.height,
            tokens = tokens,
            timings = OcrTimings(
                coldStartMs = coldStartMs,
                preprocessMs = preprocessMs,
                detectMs = detectionMs,
                recognizeMs = recognitionMs,
                totalMs = SystemClock.elapsedRealtime() - started,
            ),
            warnings = warnings,
        )
    }

    private fun load(): Model {
        val loadStarted = SystemClock.elapsedRealtime()
        val environment = OrtEnvironment.getEnvironment()
        val threads = java.lang.Runtime.getRuntime().availableProcessors().coerceIn(2, 4)
        val options = OrtSession.SessionOptions().apply {
            setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
            setIntraOpNumThreads(threads)
            setInterOpNumThreads(1)
            // XNNPACK speeds up the conv-heavy det/rec graphs on ARM. It is an
            // optional accelerator: any failure falls back to the default CPU provider.
            if (DetectionParams.USE_XNNPACK) runCatching { addXnnpack(mapOf("intra_op_num_threads" to "$threads")) }
        }
        try {
            val dictionary = ModelDictionary.load(appContext)
            val detection = environment.createSession(readAsset("models/det/inference.onnx"), options)
            val recognition = environment.createSession(readAsset("models/rec/inference.onnx"), options)
            coldStartMs = SystemClock.elapsedRealtime() - loadStarted
            return Model(
                environment = environment,
                detection = detection,
                recognition = recognition,
                detectionInput = detection.inputNames.first(),
                recognitionInput = recognition.inputNames.first(),
                dictionary = dictionary.characters,
            )
        } catch (error: Throwable) {
            throw IllegalStateException("The on-device OCR model could not be loaded: ${error.message}", error)
        } finally {
            options.close()
        }
    }

    private fun readAsset(path: String): ByteArray = appContext.assets.open(path).use { it.readBytes() }

    private fun runDetection(active: Model, prepared: DetPreprocess.Prepared, workWidth: Int, workHeight: Int): List<DbPostProcess.Detection> {
        val input = OnnxTensor.createTensor(
            active.environment,
            FloatBuffer.wrap(prepared.data),
            longArrayOf(1, 3, prepared.height.toLong(), prepared.width.toLong()),
        )
        try {
            active.detection.run(mapOf(active.detectionInput to input)).use { result ->
                val tensor = result.get(0) as? OnnxTensor ?: return emptyList()
                val shape = tensor.info.shape
                require(shape.size == 4) { "Unexpected text-detection output shape." }
                val height = shape[2].toInt()
                val width = shape[3].toInt()
                if (height <= 0 || width <= 0) return emptyList()
                val probability = FloatArray(height * width)
                val buffer = tensor.floatBuffer
                buffer.rewind()
                buffer.get(probability)
                return DbPostProcess.process(
                    probability = probability,
                    height = height,
                    width = width,
                    threshold = DetectionParams.THRESHOLD,
                    boxThreshold = DetectionParams.BOX_THRESHOLD,
                    unclipRatio = DetectionParams.UNCLIP_RATIO,
                    originalWidth = workWidth,
                    originalHeight = workHeight,
                )
            }
        } finally {
            input.close()
        }
    }

    private fun recognizeAll(
        active: Model,
        source: Bitmap,
        detections: List<DbPostProcess.Detection>,
        warnings: MutableList<String>,
    ): List<OcrToken> {
        // Recognition batches are padded to the widest crop, so sort by aspect
        // ratio to keep similar widths together. Results are put back in
        // detection order afterwards so token ids stay deterministic.
        val ordered = detections.withIndex()
            .sortedWith(compareBy({ it.value.bounds.width / it.value.bounds.height.coerceAtLeast(1f) }, { it.index }))
        val recognized = ArrayList<Pair<Int, OcrToken>>(detections.size)
        val batch = ArrayDeque<Triple<Int, DbPostProcess.Detection, Bitmap>>(BATCH_SIZE)

        fun flush() {
            if (batch.isEmpty()) return
            val crops = batch.map { it.third }
            try {
                val (data, shape) = RecPreprocess.batch(crops)
                val input = OnnxTensor.createTensor(active.environment, FloatBuffer.wrap(data), shape)
                try {
                    active.recognition.run(mapOf(active.recognitionInput to input)).use { result ->
                        val tensor = result.get(0) as? OnnxTensor
                        val dims = tensor?.info?.shape ?: LongArray(0)
                        if (tensor == null || dims.size != 3) {
                            warnings.add("Unexpected text-recognition output shape.")
                            return@use
                        }
                        val lines = CtcDecoder.decode(
                            output = tensor.floatBuffer.let { buffer ->
                                buffer.rewind()
                                FloatArray(buffer.remaining()).also { buffer.get(it) }
                            },
                            batch = dims[0].toInt(),
                            timeSteps = dims[1].toInt(),
                            classes = dims[2].toInt(),
                            dictionary = active.dictionary,
                        )
                        batch.forEachIndexed { cropIndex, entry ->
                            val line = lines.getOrNull(cropIndex) ?: return@forEachIndexed
                            val text = line.text.trim()
                            if (text.isEmpty()) return@forEachIndexed
                            val bounds = entry.second.bounds
                            recognized.add(
                                entry.first to OcrToken(
                                    id = "",
                                    text = text,
                                    confidence = line.confidence,
                                    box = bounds,
                                    quad = listOf(
                                        OcrPoint(bounds.left, bounds.top),
                                        OcrPoint(bounds.right, bounds.top),
                                        OcrPoint(bounds.right, bounds.bottom),
                                        OcrPoint(bounds.left, bounds.bottom),
                                    ),
                                    detectorScore = entry.second.score,
                                    engineId = id,
                                ),
                            )
                        }
                    }
                } finally {
                    input.close()
                }
            } finally {
                crops.forEach { it.recycle() }
                batch.clear()
            }
        }

        for ((detectionIndex, detection) in ordered) {
            if (recognized.size >= OcrLimits.MAX_TOKENS) break
            val crop = cropOf(source, detection.bounds) ?: continue
            batch.add(Triple(detectionIndex, detection, crop))
            if (batch.size >= BATCH_SIZE) flush()
        }
        flush()
        batch.forEach { it.third.recycle() }
        return recognized.sortedBy { it.first }.take(OcrLimits.MAX_TOKENS)
            .mapIndexed { position, entry -> entry.second.copy(id = "t$position") }
    }

    /** Crop one detected region, rotating tall (vertical) regions for the recognizer. */
    private fun cropOf(source: Bitmap, bounds: OcrBounds): Bitmap? {
        // Pad a few pixels so thin glyph edges (colons, ascenders) are not clipped by the DB box.
        val left = (bounds.left - CROP_PADDING).toInt().coerceIn(0, source.width - 1)
        val top = (bounds.top - CROP_PADDING).toInt().coerceIn(0, source.height - 1)
        val right = (bounds.right + CROP_PADDING).toInt().coerceIn(left + 1, source.width)
        val bottom = (bounds.bottom + CROP_PADDING).toInt().coerceIn(top + 1, source.height)
        val width = right - left
        val height = bottom - top
        if (width < 4 || height < 4) return null
        val crop = try {
            Bitmap.createBitmap(source, left, top, width, height)
        } catch (_: Throwable) {
            return null
        }
        if (height.toFloat() / width.toFloat() < 1.5f) return crop
        return try {
            val rotated = Bitmap.createBitmap(crop, 0, 0, crop.width, crop.height, Matrix().apply { postRotate(-90f) }, true)
            crop.recycle()
            rotated
        } catch (_: Throwable) {
            crop
        }
    }

    override fun close() {
        synchronized(lock) {
            runtime?.close()
            runtime = null
        }
    }

    private companion object {
        const val BATCH_SIZE = 8
        const val CROP_PADDING = 3.5f
    }
}

/** DB post-processing parameters, kept together so they are easy to tune. */
internal object DetectionParams {
    const val THRESHOLD = 0.3f
    const val BOX_THRESHOLD = 0.5f
    const val UNCLIP_RATIO = 1.8f

    /** Experimental: see load(). A native crash cannot be caught, so this is off until verified on target hardware. */
    const val USE_XNNPACK = false
}

/** Recognition preprocessing: fixed 48 px height, aspect preserved, batch padded with mid-grey. */
internal object RecPreprocess {
    private const val FIXED_HEIGHT = 48
    private const val MAX_WIDTH = 3200

    fun batch(crops: List<Bitmap>): Pair<FloatArray, LongArray> {
        require(crops.isNotEmpty()) { "No text regions to recognise." }
        var maxWidth = 1
        val widths = IntArray(crops.size)
        crops.forEachIndexed { index, crop ->
            val aspect = crop.width.toFloat() / crop.height.toFloat()
            val width = ceil(FIXED_HEIGHT * aspect).toInt().coerceIn(8, MAX_WIDTH)
            widths[index] = width
            maxWidth = max(maxWidth, width)
        }
        val plane = FIXED_HEIGHT * maxWidth
        val data = FloatArray(crops.size * 3 * plane)
        crops.forEachIndexed { index, crop ->
            val scaled = Bitmap.createScaledBitmap(crop, widths[index], FIXED_HEIGHT, true)
            try {
                val pixels = IntArray(widths[index] * FIXED_HEIGHT)
                scaled.getPixels(pixels, 0, widths[index], 0, 0, widths[index], FIXED_HEIGHT)
                val luminance = IntArray(pixels.size)
                val histogram = IntArray(256)
                for ((offset, color) in pixels.withIndex()) {
                    val red = color shr 16 and 0xFF
                    val green = color shr 8 and 0xFF
                    val blue = color and 0xFF
                    val gray = (77 * red + 150 * green + 29 * blue) shr 8
                    luminance[offset] = gray
                    histogram[gray]++
                }
                val low = percentile(histogram, pixels.size / 25)
                val high = percentile(histogram, pixels.size * 9 / 10)
                val contrast = (high - low).coerceAtLeast(32)
                val base = index * 3 * plane
                for (row in 0 until FIXED_HEIGHT) {
                    for (column in 0 until widths[index]) {
                        val gray = luminance[row * widths[index] + column]
                        val offset = base + row * maxWidth + column
                        val value = ((gray - low).toFloat() / contrast).coerceIn(0f, 1f) * 2f - 1f
                        data[offset] = value
                        data[offset + plane] = value
                        data[offset + 2 * plane] = value
                    }
                }
            } finally {
                if (scaled !== crop) scaled.recycle()
            }
        }
        return data to longArrayOf(crops.size.toLong(), 3, FIXED_HEIGHT.toLong(), maxWidth.toLong())
    }

    private fun percentile(histogram: IntArray, rank: Int): Int {
        var count = 0
        for ((gray, frequency) in histogram.withIndex()) {
            count += frequency
            if (count > rank) return gray
        }
        return 255
    }
}
