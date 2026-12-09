package expo.modules.classnow

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileOutputStream

/** Turns a page of a PDF timetable into an image the OCR and cloud readers can use. */
internal object PdfPages {
    /** Long side of the rendered page. Big enough for small cell text, small enough for memory. */
    private const val TARGET_LONG_SIDE = 3000

    fun render(ctx: Context, uri: String, page: Int): String {
        val source = Uri.parse(uri)
        // PdfRenderer needs a seekable file, so content:// documents are copied to the cache first.
        val copy = File(ctx.cacheDir, "import-${System.currentTimeMillis()}.pdf")
        (ctx.contentResolver.openInputStream(source) ?: error("Could not open the PDF"))
            .use { input -> FileOutputStream(copy).use { input.copyTo(it) } }
        try {
            ParcelFileDescriptor.open(copy, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
                PdfRenderer(fd).use { renderer ->
                    if (renderer.pageCount == 0) error("The PDF has no pages")
                    renderer.openPage(page.coerceIn(0, renderer.pageCount - 1)).use { p ->
                        val scale = TARGET_LONG_SIDE.toFloat() / maxOf(p.width, p.height)
                        val bitmap = Bitmap.createBitmap((p.width * scale).toInt(), (p.height * scale).toInt(), Bitmap.Config.ARGB_8888)
                        bitmap.eraseColor(Color.WHITE)
                        p.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        val out = File(ctx.cacheDir, "import-${System.currentTimeMillis()}.png")
                        FileOutputStream(out).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
                        bitmap.recycle()
                        return Uri.fromFile(out).toString()
                    }
                }
            }
        } finally {
            copy.delete()
        }
    }
}
