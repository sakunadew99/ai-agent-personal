package expo.modules.sakunashield

import android.content.Context
import java.nio.ByteBuffer
import java.security.MessageDigest

/**
 * The bundled offline adult-site list (about 720,000 domains from The Block List Project, Unlicense/MIT), used when a
 * blocklist has "Adult sites" on. It backs up the phone's Private DNS filter: it still works when DNS filtering is off.
 * Built by scripts/adult-list/build.py. Loaded once, on the first adult check (about 2 MB in memory).
 */
object AdultList {
  @Volatile private var set: GcsSet? = null
  @Volatile private var failed = false

  // Very common sites are never looked up, so a rare hash match can't block them.
  private val ALLOW = setOf(
    "google.com", "google.lk", "youtube.com", "facebook.com", "instagram.com", "whatsapp.com", "wikipedia.org", "x.com",
    "twitter.com", "reddit.com", "linkedin.com", "github.com", "microsoft.com", "live.com", "bing.com", "yahoo.com",
    "duckduckgo.com", "amazon.com", "netflix.com", "spotify.com", "tiktok.com", "telegram.org", "discord.com", "zoom.us",
    "openai.com", "chatgpt.com", "anthropic.com", "claude.ai", "fiverr.com", "upwork.com", "daraz.lk", "ikman.lk",
    "adaderana.lk", "hirunews.lk", "newsfirst.lk", "gov.lk", "vercel.app", "supabase.co", "cloudflare.com", "apple.com",
  )

  /** The host (already normalised: lower case, no "www.") or any of its parent domains is on the list. */
  fun contains(ctx: Context, host: String): Boolean {
    if (host.isBlank() || ' ' in host || host in ALLOW) return false              // a search, not an address
    val s = set ?: load(ctx) ?: return false
    var h = host.trimEnd('.')
    while (h.count { it == '.' } >= 1) {
      if (h in ALLOW) return false
      if (s.contains(h)) return true
      h = h.substringAfter('.')
    }
    return false
  }

  @Synchronized private fun load(ctx: Context): GcsSet? {
    set?.let { return it }
    if (failed) return null
    return try {
      GcsSet(ctx.assets.open("adult_domains.gcs").use { it.readBytes() }).also { set = it }
    } catch (_: Exception) { failed = true; null }
  }
}

/** Reader for the Golomb-Rice coded hash set written by scripts/adult-list/build.py (layout documented there). Pure code. */
class GcsSet(blob: ByteArray) {
  private val n: Int
  private val m: Long
  private val k: Int
  private val block: Int
  private val values: LongArray
  private val positions: IntArray
  private val data: ByteArray

  init {
    require(String(blob, 0, 6, Charsets.US_ASCII) == "SKGCS1") { "not a Sakuna list" }
    val b = ByteBuffer.wrap(blob)                                     // big-endian by default
    b.position(6)
    n = b.int; m = b.long; k = b.get().toInt(); block = b.int
    val blocks = b.int
    values = LongArray(blocks); positions = IntArray(blocks)
    for (i in 0 until blocks) { values[i] = b.long; positions[i] = b.int }
    data = ByteArray(b.int)
    b.get(data)
  }

  fun contains(domain: String): Boolean {
    val digest = MessageDigest.getInstance("SHA-256").digest(domain.toByteArray(Charsets.US_ASCII))
    val h = ByteBuffer.wrap(digest, 0, 8).long
    val target = java.lang.Long.remainderUnsigned(h, m)
    if (values.isEmpty() || values[0] > target) return false
    var lo = 0; var hi = values.size - 1                              // last block whose first value <= target
    while (lo < hi) {
      val mid = (lo + hi + 1) ushr 1
      if (values[mid] <= target) lo = mid else hi = mid - 1
    }
    var cur = values[lo]
    if (cur == target) return true
    var pos = positions[lo]
    val end = minOf(n, (lo + 1) * block)
    for (j in lo * block + 1 until end) {
      var q = 0L
      while (bit(pos) == 1) { q++; pos++ }
      pos++
      var r = 0L
      repeat(k) { r = (r shl 1) or bit(pos).toLong(); pos++ }
      cur += (q shl k) or r
      if (cur == target) return true
      if (cur > target) return false
    }
    return false
  }

  private fun bit(pos: Int): Int = (data[pos ushr 3].toInt() ushr (7 - (pos and 7))) and 1
}
