package expo.modules.classnow

import android.content.Context
import java.security.SecureRandom

/** A 12-character code (about 60 bits) that links this phone to the ClassNow website. */
internal object LinkCode {
    // No 0/O or 1/I, so the code is easy to read and type.
    private const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    private const val KEY = "link_code"

    private fun prefs(c: Context) = c.getSharedPreferences("classnow_link", Context.MODE_PRIVATE)

    fun get(c: Context): String = prefs(c).getString(KEY, null) ?: reset(c)

    fun reset(c: Context): String {
        val random = SecureRandom()
        val code = (1..12).map { ALPHABET[random.nextInt(ALPHABET.length)] }.joinToString("")
        prefs(c).edit().putString(KEY, code).commit()
        return code
    }
}
