package expo.modules.classnow

import expo.modules.classnow.imaging.ImageNormalizer
import expo.modules.classnow.layout.ColorBandGrid
import expo.modules.classnow.layout.LogicalSlotMapper
import expo.modules.classnow.layout.TextAlignmentGrid
import expo.modules.classnow.ocr.OcrBounds
import expo.modules.classnow.ocr.OcrPoint
import expo.modules.classnow.ocr.OcrToken
import expo.modules.classnow.pipeline.TokenMerger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun token(id: String, text: String, left: Float, top: Float, right: Float, bottom: Float, confidence: Float = 0.9f) = OcrToken(
    id = id,
    text = text,
    confidence = confidence,
    box = OcrBounds(left, top, right, bottom),
    quad = listOf(OcrPoint(left, top), OcrPoint(right, top), OcrPoint(right, bottom), OcrPoint(left, bottom)),
    detectorScore = 0.9f,
    engineId = "test",
)

class PipelineLogicTest {
    // ---- decoding -----------------------------------------------------------------------

    @Test
    fun samplesDownOnlyWhileTheLongSideStaysAtOrAboveTheTarget() {
        assertEquals(1, ImageNormalizer.sampleSizeFor(4000, 2400))
        assertEquals(2, ImageNormalizer.sampleSizeFor(4800, 2400))
        assertEquals(2, ImageNormalizer.sampleSizeFor(5000, 2400))
        assertEquals(4, ImageNormalizer.sampleSizeFor(9600, 2400))
        assertEquals(1, ImageNormalizer.sampleSizeFor(1500, 2400))
    }

    // ---- tiling and token merge -----------------------------------------------------------

    @Test
    fun tilesCoverTheImageAndOverlap() {
        val rects = TokenMerger.tileRects(2000, 1000, 0.12f)
        assertEquals(4, rects.size)
        assertEquals(0, rects.minOf { it[0] })
        assertEquals(2000, rects.maxOf { it[2] })
        assertEquals(1000, rects.maxOf { it[3] })
        val left = rects.first { it[0] == 0 && it[1] == 0 }
        val right = rects.first { it[0] > 0 && it[1] == 0 }
        assertTrue("tiles must overlap", left[2] > right[0])
        assertTrue("tile is roughly half the image plus overlap", left[2] in 1000..1150)
    }

    @Test
    fun tileTokensMapBackToFullImageCoordinates() {
        val mapped = TokenMerger.toFullImage(listOf(token("a", "x", 20f, 40f, 120f, 80f)), 500, 300, 2f, "k0_")
        assertEquals(510f, mapped[0].box.left, 0.001f)
        assertEquals(320f, mapped[0].box.top, 0.001f)
        assertEquals(560f, mapped[0].box.right, 0.001f)
        assertEquals(340f, mapped[0].box.bottom, 0.001f)
    }

    @Test
    fun mergeDropsDuplicatesAndKeepsTheHigherConfidenceReading() {
        val base = listOf(
            token("t0", "Mathematlcs", 100f, 100f, 300f, 120f, 0.55f),
            token("t1", "Physics", 400f, 100f, 520f, 120f, 0.9f),
        )
        val extra = listOf(
            token("k0", "Mathematics", 101f, 101f, 301f, 121f, 0.95f),
            token("k1", "Physics", 401f, 100f, 521f, 121f, 0.6f),
            token("k2", "Chemistry", 700f, 100f, 840f, 120f, 0.8f),
        )
        val merged = TokenMerger.merge(base, extra)
        assertEquals(listOf("Mathematics", "Physics", "Chemistry"), merged.map { it.text })
        assertEquals(listOf("t0", "t1", "t2"), merged.map { it.id })
    }

    @Test
    fun mergePrefersTheWiderBoxOverATruncatedTileEdgeReading() {
        val base = listOf(token("t0", "09:30 AM - 11:30 AM", 100f, 100f, 400f, 120f, 0.8f))
        val extra = listOf(token("k0", "09:30 AM -", 100f, 100f, 250f, 120f, 0.99f))
        val merged = TokenMerger.merge(base, extra)
        assertEquals(1, merged.size)
        assertEquals("09:30 AM - 11:30 AM", merged[0].text)
    }

    @Test
    fun mergeIsDeterministic() {
        val a = listOf(token("t0", "B", 300f, 100f, 360f, 120f), token("t1", "A", 100f, 100f, 160f, 120f))
        val b = listOf(token("k0", "C", 100f, 300f, 160f, 320f))
        assertEquals(TokenMerger.merge(a, b), TokenMerger.merge(a, b))
        assertEquals(listOf("A", "B", "C"), TokenMerger.merge(a, b).map { it.text })
    }

    // ---- text-alignment grid ----------------------------------------------------------------

    private fun gridTokens(): List<OcrBounds> {
        val boxes = ArrayList<OcrBounds>()
        val columnCentres = listOf(100f, 300f, 500f, 700f)
        val rowTops = listOf(40f, 140f, 240f, 340f)
        for (top in rowTops) for (centre in columnCentres) {
            boxes.add(OcrBounds(centre - 40f, top, centre + 40f, top + 16f))
            boxes.add(OcrBounds(centre - 25f, top + 20f, centre + 25f, top + 36f)) // a second line in the same cell
        }
        return boxes
    }

    @Test
    fun textAlignmentBuildsColumnsAndRowsFromTokenPositions() {
        val grid = TextAlignmentGrid.build(gridTokens(), 800, 420)
        assertNotNull(grid)
        grid!!
        assertEquals("text-aligned", grid.method)
        assertEquals(5, grid.xs.size)
        assertEquals(5, grid.ys.size)
        assertEquals(16, grid.cells.size)
        // Boundaries sit between the clusters.
        assertTrue(grid.xs[1] in 140f..260f)
        assertTrue(grid.ys[1] in 76f..140f)
        // Every cell is non-degenerate.
        assertTrue(grid.cells.all { it.bounds.width > 20f && it.bounds.height > 10f })
    }

    @Test
    fun textAlignmentRejectsTooLittleText() {
        assertNull(TextAlignmentGrid.build(gridTokens().take(3), 800, 420))
    }

    @Test
    fun textAlignmentIgnoresASingleStrayTokenBetweenColumns() {
        val boxes = gridTokens() + OcrBounds(190f, 40f, 410f, 56f) // wide merged-cell token
        val grid = TextAlignmentGrid.build(boxes, 800, 420)!!
        assertEquals(5, grid.xs.size)
    }

    @Test
    fun clusteringSplitsOnGaps() {
        val groups = TextAlignmentGrid.clusterPoints(listOf(1f to 0, 2f to 1, 50f to 2, 52f to 3), 10f)
        assertEquals(listOf(listOf(0, 1), listOf(2, 3)), groups)
        val rows = TextAlignmentGrid.clusterIntervals(listOf(0f to 10f, 12f to 20f, 60f to 70f), 5f)
        assertEquals(listOf(0f to 20f, 60f to 70f), rows)
    }

    // ---- colour-band grid ---------------------------------------------------------------------

    @Test
    fun colorBandsProduceBoundariesAtFillChanges() {
        val width = 300
        val height = 180
        val palette = listOf(0xFFE6E0FF.toInt(), 0xFFDDEBFF.toInt(), 0xFFFFF3C4.toInt())
        val rowPalette = listOf(0xFFFFFFFF.toInt(), 0xFFFFD9E6.toInt(), 0xFFD9F5D9.toInt())
        val pixels = IntArray(width * height) { index ->
            val x = index % width
            val y = index / width
            // Fills alternate per cell so both axes carry colour edges.
            val column = x / 100
            val row = y / 60
            if ((row + column) % 2 == 0) palette[column] else rowPalette[row]
        }
        val grid = ColorBandGrid.detect(pixels, width, height)
        assertNotNull(grid)
        grid!!
        assertEquals("color-bands", grid.method)
        assertEquals(4, grid.xs.size)
        assertEquals(4, grid.ys.size)
        assertTrue(grid.xs[1] in 98f..102f)
        assertTrue(grid.ys[1] in 58f..62f)
    }

    @Test
    fun colorBandsReturnNothingForAFlatImage() {
        assertNull(ColorBandGrid.detect(IntArray(300 * 180) { 0xFFFFFFFF.toInt() }, 300, 180))
    }

    // ---- header detection --------------------------------------------------------------------

    @Test
    fun weekdayAndMonthDateDetection() {
        assertTrue(LogicalSlotMapper.looksLikeDate("Mon, Dec 7, 26"))
        assertTrue(LogicalSlotMapper.looksLikeDate("Mon, Dec 7, 2026"))
        assertTrue(LogicalSlotMapper.looksLikeDate("7 Dec 2026"))
        assertTrue(LogicalSlotMapper.looksLikeDate("December 7"))
        assertTrue(LogicalSlotMapper.looksLikeDate("07/12/2026"))
        assertTrue(!LogicalSlotMapper.looksLikeDate("Mathematics for AI"))
        assertTrue(!LogicalSlotMapper.looksLikeDate("09:30 AM - 11:30 AM"))
        assertEquals(listOf(0), LogicalSlotMapper.weekdayMatches("Mon, Dec 7, 26").map { it.first })
        assertEquals(listOf(1, 3), LogicalSlotMapper.weekdayMatches("Thurs and Tues").map { it.first }.sorted())
    }

    @Test
    fun mergedHeaderTextIsSplitIntoOneAnchorPerWeekday() {
        // One token holds the whole header row; positions are proportional along it.
        val header = token("h", "Mon Tue Wed Thu Fri", 200f, 20f, 1000f, 50f)
        val anchors = LogicalSlotMapper.headerAnchorsFromTokens(listOf(header), 100f, 1100f, 10f, 80f)
        assertEquals(listOf("monday", "tuesday", "wednesday", "thursday", "friday"), anchors.map { it.weekday })
        assertEquals(listOf(0, 1, 2, 3, 4), anchors.map { it.index })
        assertTrue(anchors.zipWithNext().all { (a, b) -> a.bounds.centerX < b.bounds.centerX })
        assertTrue(anchors.zipWithNext().all { (a, b) -> kotlin.math.abs(a.bounds.right - b.bounds.left) < 1f })
    }

    @Test
    fun dateFragmentsAreAttachedToTheirColumn() {
        val tokens = listOf(
            token("a", "Mon", 150f, 20f, 250f, 40f),
            token("b", "Dec 7, 26", 140f, 44f, 260f, 64f),
            token("c", "Tue", 450f, 20f, 550f, 40f),
            token("d", "Dec 8, 26", 440f, 44f, 560f, 64f),
        )
        val anchors = LogicalSlotMapper.headerAnchorsFromTokens(tokens, 100f, 700f, 10f, 80f)
        assertEquals(2, anchors.size)
        assertEquals("Mon Dec 7, 26", anchors[0].rawText)
        assertEquals("Tue Dec 8, 26", anchors[1].rawText)
    }

    @Test
    fun aRangeTitleIsNotMistakenForAWeekdayHeader() {
        val title = token("t", "Mon - Fri", 400f, 20f, 460f, 40f)
        assertTrue(LogicalSlotMapper.headerAnchorsFromTokens(listOf(title), 100f, 1100f, 10f, 80f).isEmpty())
    }
}
