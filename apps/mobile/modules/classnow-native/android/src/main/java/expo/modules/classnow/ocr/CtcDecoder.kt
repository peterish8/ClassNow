package expo.modules.classnow.ocr

/** Greedy CTC decoding with per-character confidence averaging, as in PP-OCR. */
internal object CtcDecoder {
    data class Line(val text: String, val confidence: Float)

    fun decode(output: FloatArray, batch: Int, timeSteps: Int, classes: Int, dictionary: List<String>): List<Line> {
        require(output.size >= batch * timeSteps * classes) { "Recognition output does not match its shape." }
        val lines = ArrayList<Line>(batch)
        for (b in 0 until batch) {
            val base = b * timeSteps * classes
            val builder = StringBuilder()
            var kept = 0f
            var keptCount = 0
            var previous = -1
            for (t in 0 until timeSteps) {
                val offset = base + t * classes
                var best = 0
                var bestValue = output[offset]
                for (c in 1 until classes) {
                    val value = output[offset + c]
                    if (value > bestValue) {
                        bestValue = value
                        best = c
                    }
                }
                if (best != 0 && best != previous) {
                    val character = dictionary.getOrNull(best - 1)
                    if (character != null) {
                        builder.append(character)
                        kept += bestValue
                        keptCount++
                    }
                }
                previous = best
            }
            lines.add(Line(builder.toString(), if (keptCount > 0) kept / keptCount else 0f))
        }
        return lines
    }
}
