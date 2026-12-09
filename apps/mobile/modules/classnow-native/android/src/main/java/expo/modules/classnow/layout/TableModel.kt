package expo.modules.classnow.layout

import expo.modules.classnow.ocr.OcrBounds
import expo.modules.classnow.ocr.OcrPoint
import expo.modules.classnow.ocr.OcrToken

internal enum class CellRole { TITLE, DAY_HEADER, TIME_HEADER, FACULTY_LABEL, SUBJECT, FACULTY, EMPTY, METADATA }

/** A physical grid cell with the text that was spatially assigned to it. */
internal data class MappedCell(
    val cell: GridCell,
    val role: CellRole,
    val text: String,
    val lines: List<String>,
    val confidence: Float,
    val geometryConfidence: Float,
    val tokens: List<OcrToken>,
)

internal data class DayAnchor(
    val index: Int,
    val weekday: String?,
    val rawText: String,
    val bounds: OcrBounds,
    val cellId: String,
    val confidence: Float,
)

internal data class TimeAnchor(
    val index: Int,
    val rawText: String,
    val bounds: OcrBounds,
    val cellId: String,
    val confidence: Float,
)

/**
 * A logical timetable region: one subject area mapped to the days it spans and
 * the time anchors it covers. Physical row spans and time slots are kept apart
 * because a 90-minute class occupying two period rows is one event.
 */
internal data class Region(
    val id: String,
    val cellId: String,
    val days: List<Int>,
    val timeFrom: Int,
    val timeTo: Int,
    val allDay: Boolean,
    val subjectText: String,
    val subjectConfidence: Float,
    val facultyText: String,
    val facultyConfidence: Float,
    val bounds: OcrBounds,
    val sourceQuad: List<OcrPoint>,
    val geometryConfidence: Float,
    val warnings: List<String>,
)

internal data class TableModel(
    val title: String?,
    val titleConfidence: Float,
    val orientation: String,
    val days: List<DayAnchor>,
    val times: List<TimeAnchor>,
    val regions: List<Region>,
    val cells: List<MappedCell>,
    val warnings: List<String>,
)
