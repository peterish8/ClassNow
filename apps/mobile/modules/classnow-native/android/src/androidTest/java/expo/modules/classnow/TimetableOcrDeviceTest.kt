package expo.modules.classnow

import android.net.Uri
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import expo.modules.classnow.ocr.PaddleOcrEngine
import expo.modules.classnow.pipeline.ImportJson
import expo.modules.classnow.pipeline.TimetableImportEngine
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class TimetableOcrDeviceTest {
    @Test
    fun recordsExternalFixture() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val directory = requireNotNull(instrumentation.targetContext.getExternalFilesDir(null))
        val image = File(directory, "import-fixture.png")
        assumeTrue("Supply import-fixture.png in the test app's external files", image.isFile)
        val engine = PaddleOcrEngine(instrumentation.targetContext)
        try {
            val result = TimetableImportEngine(engine).import(instrumentation.targetContext, Uri.fromFile(image).toString())
            File(directory, "import-fixture-result.json").writeText(ImportJson.encode(result))
        } finally {
            engine.close()
        }
    }

    @Test
    fun importsWeek19ThroughProductionPipeline() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val image = File(context.cacheDir, "classnow-week19-test.png")
        instrumentation.context.assets.open("timetable.png").use { input ->
            image.outputStream().use { output -> input.copyTo(output) }
        }

        val engine = PaddleOcrEngine(context)
        try {
            val scanner = TimetableImportEngine(engine)
            val uri = Uri.fromFile(image).toString()
            val result = scanner.import(context, uri)
            val output = File(context.getExternalFilesDir(null), "week19-production.json")
            output.writeText(ImportJson.encode(result))
            Log.i("ClassNowBench", "production=$output timings=${result.timings} " +
                "days=${result.table.days.size} slots=${result.table.times.size} regions=${result.table.regions.size}")

            assertEquals("seven weekday anchors", 7, result.table.days.size)
            assertEquals("six time anchors", 6, result.table.times.size)
            assertEquals("week metadata", "Week-19", result.table.title)
            assertEquals("28 timed events and two day statuses", 30, result.table.regions.sumOf { it.days.size })

            val merged = result.table.regions.single { it.subjectText.contains("Data Science", ignoreCase = true) }
            assertEquals("merged subject spans two periods", 1, merged.timeTo - merged.timeFrom)
            val box = merged.bounds
            val reread = scanner.readCell(context, uri, box.left, box.top, box.right, box.bottom)
            assertTrue("selected source cell is readable", reread.contains("Science", ignoreCase = true))
        } finally {
            engine.close()
            image.delete()
        }
    }
}
