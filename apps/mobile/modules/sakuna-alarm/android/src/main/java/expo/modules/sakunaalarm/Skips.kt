package expo.modules.sakunaalarm

import java.time.LocalDate

/** Skip-next and pause-until dates (yyyy-MM-dd, or blank). Plain code, unit-tested off the phone. */
object Skips {
  fun date(s: String): LocalDate? = if (s.isBlank()) null else try { LocalDate.parse(s) } catch (_: Exception) { null }
}
