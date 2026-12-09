package expo.modules.classnow

import expo.modules.classnow.layout.GridDetector
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Grid reconstruction on the real Week 19 image, running on the host JVM.
 *
 * The luminance plane of `tests/timetable.png` is stored as a raw fixture
 * (`tests/fixtures/ocr/week19-luminance.bin`) so the pixel geometry can be
 * exercised without an emulator. This is a fast regression signal for the table
 * structure; the OCR + full pipeline check runs on a device.
 */
class GridDetectorTest {
    private fun luminance(): Triple<IntArray, Int, Int> {
        val roots = listOf(File("../../../tests"), File("../../../../tests"), File("tests"))
        val root = roots.firstOrNull { File(it, "fixtures/ocr/week19-luminance.bin").exists() }
            ?: error("fixtures not found from ${File(".").absolutePath}")
        val meta = JSONObject(File(root, "fixtures/ocr/week19-luminance.json").readText())
        val width = meta.getInt("width")
        val height = meta.getInt("height")
        val bytes = File(root, "fixtures/ocr/week19-luminance.bin").readBytes()
        require(bytes.size == width * height) { "luminance fixture has the wrong size" }
        val luminance = IntArray(bytes.size) { bytes[it].toInt() and 0xFF }
        return Triple(luminance, width, height)
    }

    @Test
    fun detectsTheWeek19GridWithItsMergedCells() {
        val (luminance, width, height) = luminance()
        val histogram = IntArray(256)
        for (value in luminance) histogram[value]++
        val otsu = expo.modules.classnow.imaging.ImagePixels.otsu(luminance)
        val darkFraction = luminance.count { it <= otsu }.toDouble() / luminance.size
        println("[grid] otsu=$otsu darkFraction=${"%.3f".format(darkFraction)} black=${histogram[0]} white=${histogram[255]}")
        val grid = GridDetector.detect(luminance, width, height, emptyList())
        println("[grid] method=${grid.method} xs=${grid.xs.size} ys=${grid.ys.size} cells=${grid.cells.size}")
        println("[grid] xs=${grid.xs}")
        println("[grid] ys=${grid.ys}")
        assertEquals("wired", grid.method)
        assertTrue("expected 8 columns (time + 7 days), got ${grid.xs.size - 1}", grid.xs.size - 1 in 7..9)
        assertTrue("expected 11 row bands, got ${grid.ys.size - 1}", grid.ys.size - 1 in 10..12)
        assertTrue("lunch must merge five day columns", grid.cells.any { it.colSpan >= 5 })
        assertTrue("a day column must be merged vertically", grid.cells.any { it.rowSpan >= 5 })
        assertTrue("Monday's double period must merge two rows", grid.cells.any { it.rowSpan == 2 && it.colSpan == 1 })
        assertTrue(grid.warnings.isEmpty())
        assertTrue(grid.cells.size < (grid.xs.size - 1) * (grid.ys.size - 1))
    }
}
