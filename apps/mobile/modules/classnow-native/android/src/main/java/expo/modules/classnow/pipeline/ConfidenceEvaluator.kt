package expo.modules.classnow.pipeline

import expo.modules.classnow.layout.MappedCell
import expo.modules.classnow.layout.Region
import expo.modules.classnow.layout.TableModel

/**
 * Field-level confidence, without a single "event is correct" number.
 *
 * Text, geometry, day assignment and faculty association fail independently, so
 * they are reported separately. Values are evidence-weighted, not calibrated
 * probabilities, and the review UI treats anything below its own threshold as
 * "check me" rather than hiding it.
 */
internal object ConfidenceEvaluator {
    private const val LOW_TEXT = 0.72f
    private const val LOW_GEOMETRY = 0.75f

    data class FieldConfidence(
        val text: Float,
        val geometry: Float,
        val dayAssignment: Float,
        val timeAssignment: Float,
        val faculty: Float?,
        val requiresReview: Boolean,
        val warnings: List<String>,
    )

    fun evaluate(region: Region, model: TableModel): FieldConfidence {
        val daysAsColumns = model.orientation == "days-as-columns"
        val dayCoverage = region.days.map { index ->
            model.days.getOrNull(index)?.let { anchor ->
                if (daysAsColumns) anchor.bounds.overlapX(region.bounds) else anchor.bounds.overlapY(region.bounds)
            } ?: 0f
        }
        val timeCoverage = (region.timeFrom..region.timeTo).map { index ->
            val anchor = model.times.getOrNull(index)
            if (anchor == null) 0f
            else if (daysAsColumns) anchor.bounds.overlapY(region.bounds)
            else anchor.bounds.overlapX(region.bounds)
        }
        val dayAssignment = if (dayCoverage.isEmpty()) 0f else dayCoverage.min()
        val timeAssignment = if (region.allDay) 1f else timeCoverage.minOrNull() ?: 0f

        val warnings = region.warnings.toMutableList()
        if (region.subjectConfidence < LOW_TEXT) warnings.add("Low confidence reading “${region.subjectText}”.")
        if (region.geometryConfidence < LOW_GEOMETRY) warnings.add("The geometry of this entry is uncertain.")
        if (dayAssignment < 0.5f) warnings.add("The weekday for this entry is uncertain.")
        if (timeAssignment < 0.5f) warnings.add("The time slot for this entry is uncertain.")

        val requiresReview = region.subjectConfidence < LOW_TEXT ||
            region.geometryConfidence < LOW_GEOMETRY ||
            dayAssignment < 0.6f ||
            timeAssignment < 0.6f

        return FieldConfidence(
            text = region.subjectConfidence,
            geometry = region.geometryConfidence,
            dayAssignment = dayAssignment,
            timeAssignment = timeAssignment,
            faculty = if (region.facultyText.isBlank()) null else region.facultyConfidence,
            requiresReview = requiresReview,
            warnings = warnings.distinct(),
        )
    }

    fun status(model: TableModel, cellCount: Int): ImportStatus {
        if (cellCount == 0 || model.cells.all { it.text.isBlank() }) return ImportStatus.UNREADABLE_IMAGE
        if (model.days.isEmpty() || model.times.isEmpty()) return ImportStatus.UNSUPPORTED_LAYOUT
        if (model.regions.isEmpty()) return ImportStatus.UNSUPPORTED_LAYOUT
        val uncertain = model.regions.any { region ->
            region.subjectConfidence < LOW_TEXT || region.geometryConfidence < LOW_GEOMETRY || region.warnings.isNotEmpty()
        }
        return if (uncertain) ImportStatus.NEEDS_CORRECTION else ImportStatus.READY_FOR_REVIEW
    }

    /** Cells worth a second, magnified recognition pass. */
    fun rescanCandidates(model: TableModel, limit: Int = 6): List<MappedCell> = model.cells
        .filter { it.text.isNotBlank() && it.role in setOf(expo.modules.classnow.layout.CellRole.SUBJECT, expo.modules.classnow.layout.CellRole.DAY_HEADER, expo.modules.classnow.layout.CellRole.TIME_HEADER, expo.modules.classnow.layout.CellRole.FACULTY) }
        .filter { it.confidence < LOW_TEXT || it.geometryConfidence < LOW_GEOMETRY }
        .sortedBy { it.confidence }
        .take(limit)
}
