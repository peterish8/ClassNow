package expo.modules.classnow.ocr

import android.content.Context
import org.json.JSONObject

/**
 * Character dictionary shipped with the PP-OCR recognition model.
 *
 * PP-OCRv6 ships the class list inside `inference.yml` under
 * `PostProcess.character_dict`. Index 0 of the model output is the CTC blank, so
 * character *k* is `dictionary[k - 1]`.
 */
internal class ModelDictionary private constructor(val characters: List<String>) {
    val size: Int get() = characters.size

    fun character(index: Int): String? = characters.getOrNull(index)

    companion object {
        private const val ASSET = "models/rec/inference.yml"

        fun load(context: Context): ModelDictionary {
            val text = context.assets.open(ASSET).bufferedReader().use { it.readText() }
            return ModelDictionary(parse(text))
        }

        fun parse(content: String): List<String> {
            val lines = content.replace("\r\n", "\n").replace('\r', '\n').split('\n')
            val postProcess = lines.indexOfFirst { it.trim() == "PostProcess:" }
            require(postProcess >= 0) { "OCR dictionary is missing its PostProcess section." }
            val sectionIndent = leadingSpaces(lines[postProcess])
            var index = postProcess + 1
            var dictIndent = -1
            while (index < lines.size) {
                val line = lines[index]
                val trimmed = line.trim()
                if (trimmed.isEmpty() || trimmed.startsWith("#")) {
                    index++
                    continue
                }
                val indent = leadingSpaces(line)
                if (indent <= sectionIndent) break
                if (trimmed == "character_dict:") {
                    dictIndent = indent
                    break
                }
                index++
            }
            require(dictIndent >= 0) { "OCR dictionary has no character_dict." }
            val characters = mutableListOf<String>()
            index++
            while (index < lines.size) {
                val raw = lines[index]
                val indent = leadingSpaces(raw)
                val body = raw.substring(indent)
                val trimmed = body.trim()
                if (trimmed.isEmpty() || trimmed.startsWith("#")) {
                    index++
                    continue
                }
                if (!body.startsWith("-")) {
                    if (indent <= dictIndent) break
                    index++
                    continue
                }
                characters.add(scalar(body.substring(1)))
                index++
            }
            require(characters.isNotEmpty()) { "OCR dictionary is empty." }
            if (characters.last() != " ") characters.add(" ")
            return characters
        }

        private fun scalar(rawValue: String): String {
            val value = rawValue.dropWhile { it == ' ' }
            return when {
                value.length >= 2 && value.first() == '\'' && value.last() == '\'' ->
                    value.substring(1, value.length - 1).replace("''", "'")
                value.length >= 2 && value.first() == '"' && value.last() == '"' ->
                    value.substring(1, value.length - 1)
                        .replace("\\\"", "\"")
                        .replace("\\\\", "\\")
                        .replace("\\n", "\n")
                        .replace("\\r", "\r")
                        .replace("\\t", "\t")
                else -> value
            }
        }

        private fun leadingSpaces(line: String): Int = line.indexOfFirst { it != ' ' }.let { if (it < 0) line.length else it }
    }
}

/** Describes the bundled model, for diagnostics and the review screen. */
internal data class OcrModelInfo(val engine: String, val variant: String, val license: String) {
    companion object {
        private const val ASSET = "models/manifest.json"
        private const val FALLBACK_ENGINE = "ppocr-v6-tiny"

        fun read(context: Context): OcrModelInfo = try {
            val json = JSONObject(context.assets.open(ASSET).bufferedReader().use { it.readText() })
            OcrModelInfo(
                engine = json.optString("engine", FALLBACK_ENGINE),
                variant = json.optString("variant", "tiny"),
                license = json.optString("license", "Apache-2.0"),
            )
        } catch (_: Throwable) {
            OcrModelInfo(FALLBACK_ENGINE, "tiny", "Apache-2.0")
        }
    }
}
