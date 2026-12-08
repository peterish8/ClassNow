package expo.modules.classnow.pipeline

import expo.modules.classnow.layout.TableModel
import expo.modules.classnow.ocr.OcrBounds
import expo.modules.classnow.ocr.OcrPoint
import org.json.JSONArray
import org.json.JSONObject

/**
 * Serialization boundary for the React Native side.
 *
 * Only geometry, text, role and confidence travel; bitmaps never do. Every cell
 * carries the quad of its source region so the review screen can highlight the
 * exact place in the picture the user picked.
 */
internal object ImportJson {
    const val SCHEMA_VERSION = 2

    fun encode(result: ImportResult): String {
        val model = result.table
        val root = JSONObject()
        root.put("schemaVersion", SCHEMA_VERSION)
        root.put("status", result.status.name)
        root.put("engine", result.engine)
        root.put("modelVariant", result.modelVariant)
        root.put("orientation", model.orientation)
        root.put("passes", result.passes)
        root.put("rescannedCells", result.rescannedCells)
        root.put(
            "source",
            JSONObject()
                .put("width", result.source.width)
                .put("height", result.source.height)
                .put("exifRotation", result.source.exifRotation)
                .put("perspectiveCorrected", result.source.perspectiveCorrected)
                .put("deskewDegrees", result.source.deskewDegrees.toDouble()),
        )
        root.put(
            "quality",
            JSONObject()
                .put("score", result.quality.score.toDouble())
                .put("sharpness", result.quality.sharpness.toDouble())
                .put("contrast", result.quality.contrast.toDouble())
                .put("resolution", result.quality.resolution.toDouble())
                .put("warnings", JSONArray(result.quality.warnings)),
        )
        root.put(
            "timings",
            JSONObject()
                .put("decodeMs", result.timings.decodeMs)
                .put("ocrMs", result.timings.ocrMs)
                .put("layoutMs", result.timings.layoutMs)
                .put("rescanMs", result.timings.rescanMs)
                .put("totalMs", result.timings.totalMs)
                .put("coldStartMs", result.ocrTimings.coldStartMs),
        )
        root.put("title", JSONObject().put("text", model.title ?: JSONObject.NULL).put("confidence", model.titleConfidence.toDouble()))
        root.put("days", daysJson(model))
        root.put("times", timesJson(model))
        root.put("cells", cellsJson(result))
        root.put("regions", regionsJson(model))
        root.put("warnings", JSONArray(result.warnings))
        return root.toString()
    }

    private fun daysJson(model: TableModel): JSONArray {
        val array = JSONArray()
        for (day in model.days) {
            array.put(
                JSONObject()
                    .put("index", day.index)
                    .put("weekday", day.weekday ?: JSONObject.NULL)
                    .put("text", day.rawText)
                    .put("confidence", day.confidence.toDouble())
                    .put("cellId", day.cellId)
                    .put("bounds", boundsJson(day.bounds)),
            )
        }
        return array
    }

    private fun timesJson(model: TableModel): JSONArray {
        val array = JSONArray()
        for (time in model.times) {
            array.put(
                JSONObject()
                    .put("index", time.index)
                    .put("text", time.rawText)
                    .put("confidence", time.confidence.toDouble())
                    .put("cellId", time.cellId)
                    .put("bounds", boundsJson(time.bounds)),
            )
        }
        return array
    }

    private fun cellsJson(result: ImportResult): JSONArray {
        val array = JSONArray()
        for (cell in result.table.cells) {
            val bounds = JSONObject()
                .put("left", cell.cell.bounds.left.toDouble())
                .put("top", cell.cell.bounds.top.toDouble())
                .put("right", cell.cell.bounds.right.toDouble())
                .put("bottom", cell.cell.bounds.bottom.toDouble())
            array.put(
                JSONObject()
                    .put("id", cell.cell.id)
                    .put("row", cell.cell.row)
                    .put("col", cell.cell.col)
                    .put("rowSpan", cell.cell.rowSpan)
                    .put("colSpan", cell.cell.colSpan)
                    .put("role", cell.role.name)
                    .put("text", cell.text)
                    .put("confidence", cell.confidence.toDouble())
                    .put("geometryConfidence", cell.geometryConfidence.toDouble())
                    .put("bounds", bounds)
                    .put("quad", pointsJson(result.cellQuads[cell.cell.id] ?: emptyList())),
            )
        }
        return array
    }

    private fun regionsJson(model: TableModel): JSONArray {
        val array = JSONArray()
        for (region in model.regions) {
            val confidence = ConfidenceEvaluator.evaluate(region, model)
            array.put(
                JSONObject()
                    .put("id", region.id)
                    .put("cellId", region.cellId)
                    .put("days", JSONArray(region.days))
                    .put("timeFrom", region.timeFrom)
                    .put("timeTo", region.timeTo)
                    .put("allDay", region.allDay)
                    .put("subjectText", region.subjectText)
                    .put("subjectConfidence", region.subjectConfidence.toDouble())
                    .put("facultyText", region.facultyText)
                    .put("facultyConfidence", if (region.facultyText.isBlank()) JSONObject.NULL else region.facultyConfidence.toDouble())
                    .put("geometryConfidence", region.geometryConfidence.toDouble())
                    .put("bounds", boundsJson(region.bounds))
                    .put(
                        "confidence",
                        JSONObject()
                            .put("text", confidence.text.toDouble())
                            .put("geometry", confidence.geometry.toDouble())
                            .put("day", confidence.dayAssignment.toDouble())
                            .put("time", confidence.timeAssignment.toDouble())
                            .put("faculty", confidence.faculty?.toDouble() ?: JSONObject.NULL)
                            .put("requiresReview", confidence.requiresReview),
                    )
                    .put("warnings", JSONArray(confidence.warnings)),
            )
        }
        return array
    }

    private fun boundsJson(bounds: OcrBounds): JSONObject = JSONObject()
        .put("left", bounds.left.toDouble())
        .put("top", bounds.top.toDouble())
        .put("right", bounds.right.toDouble())
        .put("bottom", bounds.bottom.toDouble())

    private fun pointsJson(points: List<OcrPoint>): JSONArray {
        val array = JSONArray()
        for (point in points) array.put(JSONArray().put(point.x.toDouble()).put(point.y.toDouble()))
        return array
    }
}
