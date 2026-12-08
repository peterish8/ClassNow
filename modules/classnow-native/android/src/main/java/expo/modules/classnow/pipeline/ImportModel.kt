package expo.modules.classnow.pipeline

import expo.modules.classnow.imaging.ImageQuality
import expo.modules.classnow.imaging.SourceImage
import expo.modules.classnow.layout.TableModel

internal enum class ImportStatus { READY_FOR_REVIEW, NEEDS_CORRECTION, UNSUPPORTED_LAYOUT, UNREADABLE_IMAGE }

internal data class StageTimings(
    val decodeMs: Long = 0,
    val ocrMs: Long = 0,
    val layoutMs: Long = 0,
    val rescanMs: Long = 0,
    val totalMs: Long = 0,
)

internal data class ImportResult(
    val status: ImportStatus,
    val engine: String,
    val modelVariant: String,
    val source: SourceImage,
    val quality: ImageQuality,
    val table: TableModel,
    val timings: StageTimings,
    val ocrTimings: expo.modules.classnow.ocr.OcrTimings,
    val warnings: List<String>,
    val passes: Int,
    val rescannedCells: Int,
    val cellQuads: Map<String, List<expo.modules.classnow.ocr.OcrPoint>>,
)
