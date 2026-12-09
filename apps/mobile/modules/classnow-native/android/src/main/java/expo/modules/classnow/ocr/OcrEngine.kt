package expo.modules.classnow.ocr

import android.graphics.Bitmap

/**
 * Pluggable text recognizer.
 *
 * The timetable pipeline only depends on this interface, so a provider can be
 * swapped (or cross-checked in a development build) without touching layout or
 * semantic code. Providers must be safe to call from one background thread and
 * must not perform any network access.
 */
internal interface OcrEngine {
    /** Stable identifier, e.g. `ppocr-v6-tiny`, recorded in extraction provenance. */
    val id: String

    fun recognize(bitmap: Bitmap): OcrDocument

    fun close()
}

/** Bounded execution guard: recognition never runs past these limits. */
internal object OcrLimits {
    const val MAX_TOKENS = 600
    const val MAX_INPUT_SIDE = 2600
    const val MIN_INPUT_SIDE = 200
}
