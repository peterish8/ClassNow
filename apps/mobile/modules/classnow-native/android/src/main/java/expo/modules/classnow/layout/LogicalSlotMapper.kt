package expo.modules.classnow.layout

import expo.modules.classnow.ocr.OcrBounds
import expo.modules.classnow.ocr.OcrToken
import kotlin.math.abs

/**
 * Physical cells -> logical timetable regions.
 *
 * Time anchors come from the timetable's own time labels, so a cell holding two
 * period labels yields two anchors, and a subject cell that covers both becomes
 * one 90-minute region instead of two classes. Day anchors come from the weekday
 * header cells. The mapper never invents a subject, date or time: when an anchor
 * is missing the region is dropped with a warning and the UI asks for review.
 */
internal object LogicalSlotMapper {
    private val WEEKDAYS = listOf("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
    private val TIME_LABEL = Regex(
        """\b(?:\d{1,2}\s*[:;.]+\s*\d{2}|(?:1[0-2]|[1-9])[ \t]*[0-5]\d\s*[AP]r?m\b)""",
        RegexOption.IGNORE_CASE,
    )
    private val NUMERIC_DATE = Regex("""\b(?:20\d{2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,2}|\d{1,2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*(?:20\d{2}|\d{2}))\b""")
    private val MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?"
    /** "Dec 7", "Dec 7, 26", "December 7, 2026", "7 Dec 2026". */
    private val MONTH_DATE = Regex(
        """\b(?:(?:$MONTHS)\.?\s*\d{1,2}(?:st|nd|rd|th)?\b(?!\s*[:;]\d)|\d{1,2}(?:st|nd|rd|th)?\s+(?:$MONTHS)\b\.?)""",
        RegexOption.IGNORE_CASE,
    )
    private val WEEKDAY_REGEXES = listOf(
        "monday|mon", "tuesday|tues|tue", "wednesday|weds|wed", "thursday|thurs|thur|thu",
        "friday|fri", "saturday|sat", "sunday|sun",
    ).map { Regex("""\b(?:$it)\b""", RegexOption.IGNORE_CASE) }
    private val DURATION_LABEL = Regex("""^\s*\d{1,3}\s*(?:min(?:ute)?s?|mimns?)\.?\s*$""", RegexOption.IGNORE_CASE)
    private val FACULTY_LABEL = Regex("""\bfacu?l?t?y\b""", RegexOption.IGNORE_CASE)

    fun build(grid: DetectedGrid, cells: List<MappedCell>, warnings: MutableList<String>): TableModel {
        if (grid.xs.size < 3 || grid.ys.size < 3) {
            return TableModel(null, 0f, "unknown", emptyList(), emptyList(), emptyList(), cells, warnings.toList())
        }
        val tableLeft = grid.xs.first()
        val tableRight = grid.xs.last()
        val tableTop = grid.ys.first()
        val tableBottom = grid.ys.last()
        val tableWidth = (tableRight - tableLeft).coerceAtLeast(1f)

        val title = cells
            .filter { it.text.isNotBlank() && it.cell.bounds.width >= tableWidth * 0.45f }
            .minByOrNull { it.cell.row }
        val topRows = (0 until minOf(3, grid.ys.size - 1)).toSet()

        val dateCells = cells.filter { cell ->
            weekdayOf(cell.text) != null || looksLikeDate(cell.text)
        }
        val dateColumns = dateCells.filter { it.cell.col > 0 && it.cell.row in topRows }
        val dateRows = dateCells.filter { it.cell.col <= 1 }
        val gridDaysAsColumns = dateColumns.distinctBy { it.cell.col }.size >= dateRows.distinctBy { it.cell.row }.size
        val gridDayCells = if (gridDaysAsColumns) dateColumns else dateRows

        // The grid may have merged several header cells into one ("Mon Tue Wed ..."), or
        // missed the header rules entirely. Weekday words found anywhere in the top band
        // then become column anchors on their own, placed by where the text sits.
        val gridDayColumnCount = if (gridDaysAsColumns) gridDayCells.distinctBy { it.cell.col }.size else 0
        val mergedHeader = gridDayCells.any { it.cell.colSpan > 1 && weekdayMatches(it.text).size > 1 }
        val split = if (gridDayCells.isEmpty() || mergedHeader || (gridDaysAsColumns && gridDayColumnCount < 2)) {
            splitHeaderAnchors(grid, cells, gridDayColumnCount)
        } else null
        if (split != null) warnings.add("Weekday headers were located from the text because the header cells were merged.")

        val daysAsColumns = split != null || gridDaysAsColumns
        val dayCells = split?.cells ?: gridDayCells
        if (dayCells.isEmpty()) {
            warnings.add("No dates or weekday labels were found.")
        }

        val dayAnchors = split?.anchors
            ?: if (daysAsColumns) columnDayAnchors(dayCells, warnings) else rowDayAnchors(dayCells, warnings)

        val headerBottom = split?.bottom ?: dayCells.maxOfOrNull { it.cell.bounds.bottom } ?: (grid.ys.getOrNull(1) ?: tableTop)
        val headerRight = dayCells.maxOfOrNull { it.cell.bounds.right } ?: (grid.xs.getOrNull(1) ?: tableLeft)
        val firstDateTop = split?.top ?: dayCells.minOfOrNull { it.cell.bounds.top } ?: tableTop

        // Time labels live in the first column (days as columns) or first row (days as rows).
        val timeCells = cells.filter { cell ->
            if (daysAsColumns) {
                cell.cell.col == 0 && cell.cell.bounds.top >= headerBottom - 2f && (TIME_LABEL.containsMatchIn(cell.text) || DURATION_LABEL.matches(cell.text))
            } else {
                cell.cell.bounds.bottom <= firstDateTop + 2f && cell.cell.bounds.left >= headerRight - 2f &&
                    (TIME_LABEL.findAll(cell.text).take(2).count() == 2 || DURATION_LABEL.matches(cell.text))
            }
        }
        val timeAnchors = if (daysAsColumns) {
            columnTimeAnchors(timeCells, grid, warnings)
        } else {
            rowTimeAnchors(timeCells, warnings)
        }
        if (timeAnchors.isEmpty()) warnings.add("No time labels were found, so class times are unknown.")

        val facultyBands = cells
            .filter { it.cell.col == 0 && FACULTY_LABEL.containsMatchIn(it.text) }
            .map { it.cell.row }
            .toSet()

        val roles = HashMap<String, CellRole>()
        title?.let { roles[it.cell.id] = CellRole.TITLE }
        dayCells.forEach { roles[it.cell.id] = CellRole.DAY_HEADER }
        timeCells.forEach { roles[it.cell.id] = CellRole.TIME_HEADER }
        cells.filter { it.cell.col == 0 && it.cell.row in facultyBands }.forEach { roles[it.cell.id] = CellRole.FACULTY_LABEL }

        val roomLabels = cells.filter { Regex("""^\s*(?:room|classroom|venue)\s*:?\s*$""", RegexOption.IGNORE_CASE).matches(it.text) }
        for (label in roomLabels) {
            roles[label.cell.id] = CellRole.METADATA
            cells.filter { candidate ->
                if (daysAsColumns) candidate.cell.row == label.cell.row && candidate.cell.col > label.cell.col
                else candidate.cell.col == label.cell.col && candidate.cell.row > label.cell.row
            }.forEach { roles[it.cell.id] = CellRole.METADATA }
        }
        val bodyCells = cells.filter { cell ->
            if (cell.cell.id in roles) return@filter false
            if (daysAsColumns) cell.cell.col > 0 && cell.cell.bounds.top >= headerBottom - 2f
            else cell.cell.bounds.top >= firstDateTop - 2f && cell.cell.bounds.left >= headerRight - 2f
        }

        val facultyCells = bodyCells.filter { cell ->
            val band = facultyBands.firstOrNull { cell.cell.row >= it && cell.cell.row + cell.cell.rowSpan <= it + 1 }
            if (band != null) {
                roles[cell.cell.id] = CellRole.FACULTY
                true
            } else false
        }
        val subjectCells = bodyCells.filter { it.cell.id !in roles }

        val bodyHeight = (tableBottom - headerBottom).coerceAtLeast(1f)

        val regions = ArrayList<Region>()
        for (cell in subjectCells) {
            if (cell.text.isBlank()) {
                roles[cell.cell.id] = CellRole.EMPTY
                continue
            }
            roles[cell.cell.id] = CellRole.SUBJECT
            val regionWarnings = mutableListOf<String>()
            val coveredDays = if (daysAsColumns) {
                dayAnchors.filter { anchor ->
                    anchor.bounds.overlapX(cell.cell.bounds) >= 0.35f ||
                        (cell.cell.bounds.centerX >= anchor.bounds.left && cell.cell.bounds.centerX <= anchor.bounds.right)
                }
            } else {
                dayAnchors.filter { anchor ->
                    anchor.bounds.overlapY(cell.cell.bounds) >= 0.35f ||
                        (cell.cell.bounds.centerY >= anchor.bounds.top && cell.cell.bounds.centerY <= anchor.bounds.bottom)
                }
            }
            if (coveredDays.isEmpty()) {
                regionWarnings.add("This cell could not be matched to a weekday.")
            }

            val coveredTimes = if (daysAsColumns) {
                timeAnchors.filter { anchor ->
                    anchor.bounds.overlapY(cell.cell.bounds) >= 0.35f ||
                        (cell.cell.bounds.centerY >= anchor.bounds.top && cell.cell.bounds.centerY <= anchor.bounds.bottom)
                }
            } else {
                timeAnchors.filter { anchor ->
                    anchor.bounds.overlapX(cell.cell.bounds) >= 0.35f ||
                        (cell.cell.bounds.centerX >= anchor.bounds.left && cell.cell.bounds.centerX <= anchor.bounds.right)
                }
            }

            val coversWholeDay = coveredDays.size == 1 && if (daysAsColumns) {
                cell.cell.bounds.height >= bodyHeight * 0.8f
            } else {
                cell.cell.bounds.width >= (tableRight - headerRight) * 0.8f
            }
            val allDay = coversWholeDay && (coveredTimes.isEmpty() || coveredTimes.size == timeAnchors.size)

            if (coveredTimes.isEmpty() && !allDay) {
                regionWarnings.add("No time slot matched this cell.")
            }

            val bandLabel = if (daysAsColumns) cells.firstOrNull { it.cell.col == 0 && it.cell.row == cell.cell.row } else null
            val pause = bandLabel?.text?.trim()?.takeIf { it.equals("break", true) || it.equals("lunch", true) || it.equals("recess", true) }
            val subjectText = if (pause != null && TIME_LABEL.containsMatchIn(cell.text) && !cell.text.contains(pause, ignoreCase = true)) "$pause\n"+cell.text else cell.text
            val first = coveredTimes.minOfOrNull { it.index } ?: -1
            val last = coveredTimes.maxOfOrNull { it.index } ?: first
            val facultyCell = facultyCells
                .filter { candidate ->
                    abs(candidate.cell.bounds.top - cell.cell.bounds.bottom) <= 3f &&
                        candidate.cell.bounds.overlapX(cell.cell.bounds) >= 0.3f
                }
                .minByOrNull { abs(it.cell.bounds.top - cell.cell.bounds.bottom) }

            if (cell.geometryConfidence < 0.72f) {
                regionWarnings.add("Some text crosses a cell boundary; check this entry.")
            }
            val coveredFraction = if (daysAsColumns) {
                coveredTimes.sumOf { it.bounds.intersectY(cell.cell.bounds).toDouble() } / cell.cell.bounds.height.toDouble()
            } else {
                coveredTimes.sumOf { it.bounds.intersectX(cell.cell.bounds).toDouble() } / cell.cell.bounds.width.toDouble()
            }
            val geometry = (cell.geometryConfidence * coveredFraction.coerceIn(0.0, 1.0).toFloat()).coerceIn(0f, 1f)
            if (coveredFraction > 1.15) regionWarnings.add("This cell spans more height than its time slots; confirm the end time.")

            regions.add(
                Region(
                    id = "region-${cell.cell.id}",
                    cellId = cell.cell.id,
                    days = coveredDays.map { it.index }.distinct().sorted(),
                    timeFrom = first,
                    timeTo = last,
                    allDay = allDay,
                    subjectText = subjectText,
                    subjectConfidence = cell.confidence,
                    facultyText = facultyCell?.text?.takeIf { it.isNotBlank() } ?: "",
                    facultyConfidence = facultyCell?.confidence ?: 1f,
                    bounds = cell.cell.bounds,
                    sourceQuad = emptyList(),
                    geometryConfidence = geometry,
                    warnings = regionWarnings,
                ),
            )
        }

        val roled = cells.map { it.copy(role = roles[it.cell.id] ?: if (it.text.isBlank()) CellRole.EMPTY else CellRole.METADATA) }
        if (regions.isEmpty() && cells.any { it.text.isNotBlank() }) {
            warnings.add("No timetable event could be reconstructed from the detected text.")
        }
        return TableModel(
            title = title?.text?.replace("\n", " ")?.trim(),
            titleConfidence = title?.confidence ?: 0f,
            orientation = if (daysAsColumns) "days-as-columns" else "days-as-rows",
            days = dayAnchors,
            times = timeAnchors,
            regions = regions,
            cells = roled,
            warnings = warnings.distinct(),
        )
    }

    private fun weekdayOf(text: String): Int? = weekdayMatches(text).firstOrNull()?.first

    /** True for numeric dates and for month-name dates such as "Mon, Dec 7, 26". */
    internal fun looksLikeDate(text: String): Boolean = NUMERIC_DATE.containsMatchIn(text) || MONTH_DATE.containsMatchIn(text)

    /** Every weekday word in [text] as (weekday index, range), in reading order, one per weekday. */
    internal fun weekdayMatches(text: String): List<Pair<Int, IntRange>> {
        if (text.isBlank()) return emptyList()
        val found = ArrayList<Pair<Int, IntRange>>()
        for (index in WEEKDAY_REGEXES.indices) {
            val match = WEEKDAY_REGEXES[index].find(text) ?: continue
            found.add(index to match.range)
        }
        return found.sortedBy { it.second.first }
    }

    internal class SplitHeader(val anchors: List<DayAnchor>, val cells: List<MappedCell>, val top: Float, val bottom: Float)

    private fun splitHeaderAnchors(grid: DetectedGrid, cells: List<MappedCell>, currentColumns: Int): SplitHeader? {
        val bandBottom = grid.ys[minOf(3, grid.ys.size - 1)]
        val cellOfToken = HashMap<String, MappedCell>()
        for (cell in cells) for (token in cell.tokens) cellOfToken[token.id] = cell
        val tokens = cells.flatMap { it.tokens }.distinctBy { it.id }
        val anchors = headerAnchorsFromTokens(
            tokens = tokens,
            left = grid.xs.first(),
            right = grid.xs.last(),
            top = grid.ys.first(),
            bandBottom = bandBottom,
            cellIdOf = { cellOfToken[it.id]?.cell?.id ?: "" },
        )
        if (anchors.size < 2 || anchors.size <= currentColumns) return null
        val used = tokens.filter { token ->
            token.box.centerY <= bandBottom && anchors.any { it.bounds.contains(token.box.centerX, token.box.centerY) }
        }
        val usedBottom = used.maxOfOrNull { it.box.bottom } ?: return null
        val bottom = grid.ys.firstOrNull { it >= usedBottom - 2f } ?: (usedBottom + 2f)
        val top = used.minOfOrNull { it.box.top } ?: grid.ys.first()
        val headerCells = used.mapNotNull { cellOfToken[it.id] }.distinctBy { it.cell.id }
            .filter { it.cell.bounds.height < (grid.ys.last() - grid.ys.first()) * 0.5f }
        return SplitHeader(anchors, headerCells, top, bottom)
    }

    /**
     * Day anchors from weekday words in the top band of the table, independent of the
     * physical cells. A token holding several weekdays ("Mon Tue Wed") is split at each
     * word and every part is positioned proportionally along the token; date text
     * printed under or beside a weekday ("Dec 7, 26") is attached to the nearest anchor.
     */
    internal fun headerAnchorsFromTokens(
        tokens: List<OcrToken>,
        left: Float,
        right: Float,
        top: Float,
        bandBottom: Float,
        cellIdOf: (OcrToken) -> String = { it.id },
    ): List<DayAnchor> {
        class Part(val weekday: Int, val centre: Float, val text: String, val confidence: Float, val cellId: String)
        val band = tokens.filter { it.box.centerY <= bandBottom && it.box.centerY >= top - 2f }
        val parts = ArrayList<Part>()
        val others = ArrayList<OcrToken>()
        for (token in band) {
            val matches = weekdayMatches(token.text)
            if (matches.isEmpty()) {
                others.add(token)
                continue
            }
            val length = token.text.length.coerceAtLeast(1)
            for ((position, match) in matches.withIndex()) {
                val start = if (position == 0) 0 else match.second.first
                val end = if (position + 1 < matches.size) matches[position + 1].second.first else length
                val centre = token.box.left + token.box.width * ((start + end) / 2f / length)
                parts.add(Part(match.first, centre, token.text.substring(start, end).trim(), token.confidence, cellIdOf(token)))
            }
        }
        val unique = parts.groupBy { it.weekday }.map { (_, group) -> group.maxByOrNull { it.confidence }!! }.sortedBy { it.centre }
        if (unique.size < 2) return emptyList()
        // Weekdays on one table row must be spread out; a title such as "Mon - Fri" is not a header.
        val minGap = (right - left) * 0.04f
        if (unique.zipWithNext().any { (a, b) -> b.centre - a.centre < minGap }) return emptyList()

        val anchors = ArrayList<DayAnchor>()
        for ((position, part) in unique.withIndex()) {
            val previous = unique.getOrNull(position - 1)?.centre
            val next = unique.getOrNull(position + 1)?.centre
            val lowEdge = if (previous != null) (previous + part.centre) / 2f else part.centre - ((next ?: part.centre) - part.centre) / 2f
            val highEdge = if (next != null) (part.centre + next) / 2f else part.centre + (part.centre - (previous ?: part.centre)) / 2f
            anchors.add(
                DayAnchor(
                    index = position,
                    weekday = WEEKDAYS[part.weekday],
                    rawText = part.text,
                    bounds = OcrBounds(maxOf(left, lowEdge), top, minOf(right, highEdge), bandBottom),
                    cellId = part.cellId,
                    confidence = part.confidence,
                ),
            )
        }
        // Attach date fragments to the anchor whose column they fall in.
        val withDates = anchors.map { anchor ->
            val extra = others
                .filter { anchor.bounds.contains(it.box.centerX, it.box.centerY) && looksLikeDate(it.text) }
                .sortedWith(compareBy({ it.box.top }, { it.box.left }))
                .joinToString(" ") { it.text }
            if (extra.isEmpty()) anchor else anchor.copy(rawText = "${anchor.rawText} $extra".trim())
        }
        return orderAnchors(withDates, ArrayList())
    }

    private fun columnDayAnchors(cells: List<MappedCell>, warnings: MutableList<String>): List<DayAnchor> {
        val byColumn = cells.groupBy { it.cell.col }
        val anchors = byColumn.map { (column, group) ->
            val bounds = group.drop(1).fold(group.first().cell.bounds) { acc, cell -> acc.union(cell.cell.bounds) }
            DayAnchor(
                index = column,
                weekday = group.mapNotNull { weekdayOf(it.text) }.firstOrNull()?.let { WEEKDAYS[it] },
                rawText = group.joinToString(" ") { it.text.replace("\n", " ") }.trim(),
                bounds = bounds,
                cellId = group.first().cell.id,
                confidence = SpatialTextMapper.confidence(group.flatMap { it.tokens }),
            )
        }.sortedBy { it.bounds.left }
        return orderAnchors(anchors, warnings)
    }

    private fun rowDayAnchors(cells: List<MappedCell>, warnings: MutableList<String>): List<DayAnchor> {
        val byRow = cells.groupBy { it.cell.row }
        val anchors = byRow.map { (row, group) ->
            val bounds = group.drop(1).fold(group.first().cell.bounds) { acc, cell -> acc.union(cell.cell.bounds) }
            DayAnchor(
                index = row,
                weekday = group.mapNotNull { weekdayOf(it.text) }.firstOrNull()?.let { WEEKDAYS[it] },
                rawText = group.joinToString(" ") { it.text.replace("\n", " ") }.trim(),
                bounds = bounds,
                cellId = group.first().cell.id,
                confidence = SpatialTextMapper.confidence(group.flatMap { it.tokens }),
            )
        }.sortedBy { it.bounds.top }
        return orderAnchors(anchors, warnings)
    }

    /** Re-index anchors by weekday order when every weekday was recognised. */
    private fun orderAnchors(anchors: List<DayAnchor>, warnings: MutableList<String>): List<DayAnchor> {
        if (anchors.isEmpty()) return anchors
        val indices = anchors.map { anchor -> WEEKDAYS.indexOf(anchor.weekday ?: "") }
        if (indices.any { it < 0 } || indices.distinct().size != anchors.size) {
            return anchors.mapIndexed { position, anchor -> anchor.copy(index = position) }
        }
        val sortedByWeekday = anchors.sortedBy { WEEKDAYS.indexOf(it.weekday ?: "") }
        val monotonic = sortedByWeekday == anchors
        if (!monotonic) warnings.add("Weekday labels were not in Monday-first order; they were sorted.")
        return sortedByWeekday.mapIndexed { position, anchor -> anchor.copy(index = position) }
    }

    private fun columnTimeAnchors(cells: List<MappedCell>, grid: DetectedGrid, warnings: MutableList<String>): List<TimeAnchor> {
        val anchors = ArrayList<TimeAnchor>()
        for (cell in cells) {
            val labels = labelLines(cell)
            if (labels.isEmpty()) continue
            val top = cell.cell.bounds.top
            val bottom = cell.cell.bounds.bottom
            val bandCount = cell.cell.rowSpan
            for ((position, label) in labels.withIndex()) {
                val start: Float
                val end: Float
                if (labels.size == bandCount) {
                    val bandTopIndex = cell.cell.row + position
                    start = grid.ys.getOrElse(bandTopIndex) { top }
                    end = grid.ys.getOrElse(bandTopIndex + 1) { bottom }
                } else {
                    val height = (bottom - top) / labels.size
                    start = top + height * position
                    end = start + height
                }
                anchors.add(
                    TimeAnchor(
                        index = 0,
                        rawText = label,
                        bounds = OcrBounds(cell.cell.bounds.left, start, cell.cell.bounds.right, end),
                        cellId = cell.cell.id,
                        confidence = cell.confidence,
                    ),
                )
            }
        }
        if (anchors.size > 1) {
            val sorted = anchors.sortedBy { it.bounds.top }
            val overlap = sorted.zipWithNext().any { (a, b) -> b.bounds.top < a.bounds.bottom - 2f }
            if (overlap) warnings.add("Some time labels overlap; check the period boundaries.")
        }
        return anchors.sortedBy { it.bounds.top }.mapIndexed { position, anchor -> anchor.copy(index = position) }
    }

    private fun rowTimeAnchors(cells: List<MappedCell>, warnings: MutableList<String>): List<TimeAnchor> {
        val anchors = cells.groupBy { it.cell.row }.values.maxByOrNull { it.size }.orEmpty()
            .sortedBy { it.cell.bounds.left }
            .mapIndexed { index, cell ->
                TimeAnchor(index, cell.lines.joinToString(" ").trim(), cell.cell.bounds, cell.cell.id, cell.confidence)
            }
        if (anchors.isEmpty()) warnings.add("No time labels were found in the header row.")
        return anchors
    }

    /** Each visual line that contains a time is one period label. */
    private fun labelLines(cell: MappedCell): List<String> {
        val lines = cell.lines.filter { TIME_LABEL.containsMatchIn(it) || DURATION_LABEL.matches(it) }
        return lines.map { it.replace(Regex("\\s+"), " ").trim() }
    }
}
