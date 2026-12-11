package expo.modules.sakunashield

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

/**
 * Podcast episodes saved on the phone for offline listening (in the app's private files, removed with the app).
 * Only https links, at most 400 MB per file, and never when the phone would be left with under 200 MB free.
 * Nothing about what you download is sent anywhere.
 */
object Downloads {
  private const val PREFS = "sakuna_downloads"
  private const val MAX_BYTES = 400L * 1024 * 1024
  private const val KEEP_FREE = 200L * 1024 * 1024
  private val ID = Regex("^[A-Za-z0-9_-]{1,64}$")
  private val progress = ConcurrentHashMap<String, Int>()      // 0..99 while downloading, -1 failed
  private val errors = ConcurrentHashMap<String, String>()
  private val cancelled = ConcurrentHashMap.newKeySet<String>()

  private fun dir(ctx: Context): File = File(ctx.filesDir, "sakuna-audio").apply { mkdirs() }

  fun file(ctx: Context, id: String): File? {
    if (!ID.matches(id)) return null
    val f = File(dir(ctx), "$id.audio")
    return if (f.isFile && f.length() > 0) f else null
  }

  private fun index(ctx: Context): JSONObject =
    try { JSONObject(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("index", null) ?: "{}") } catch (_: Exception) { JSONObject() }

  private fun saveIndex(ctx: Context, idx: JSONObject) {
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("index", idx.toString()).apply()
  }

  fun title(ctx: Context, id: String): String = index(ctx).optJSONObject(id)?.optString("title")?.takeIf { it.isNotBlank() } ?: "Podcast"

  /** Starts a download in the background. Returns "" when started (or already there), or a short reason. */
  fun start(ctx: Context, id: String, url: String, title: String, show: String): String {
    if (!ID.matches(id)) return "Bad episode id"
    if (!url.startsWith("https://") || url.length > 1000) return "Only https links can be downloaded"
    if (file(ctx, id) != null) return ""
    val p = progress[id]
    if (p != null && p in 0..99) return ""
    if (dir(ctx).usableSpace < KEEP_FREE) return "Not enough free space on the phone"
    val app = ctx.applicationContext
    progress[id] = 0
    errors.remove(id)
    cancelled.remove(id)
    Thread({ fetch(app, id, url, title.take(200), show.take(120)) }, "sakuna-download").start()
    return ""
  }

  private fun fetch(ctx: Context, id: String, url: String, title: String, show: String) {
    val tmp = File(dir(ctx), "$id.part")
    var conn: HttpURLConnection? = null
    try {
      conn = URL(url).openConnection() as HttpURLConnection
      conn.connectTimeout = 15_000
      conn.readTimeout = 30_000
      conn.instanceFollowRedirects = true                 // https -> https only (Java never follows a switch to http)
      conn.setRequestProperty("User-Agent", "SakunaAI/1.0 (offline podcast)")
      val code = conn.responseCode
      if (code !in 200..299) throw IOException("The podcast server answered $code")
      if (conn.url.protocol != "https") throw IOException("Only https downloads")
      val total = conn.contentLengthLong
      if (total > MAX_BYTES) throw IOException("Too big (over 400 MB)")
      if (total > 0 && dir(ctx).usableSpace < total + KEEP_FREE) throw IOException("Not enough free space on the phone")
      var done = 0L
      conn.inputStream.use { inp ->
        FileOutputStream(tmp).use { out ->
          val buf = ByteArray(64 * 1024)
          while (true) {
            val n = inp.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            done += n
            if (done > MAX_BYTES) throw IOException("Too big (over 400 MB)")
            if (id in cancelled) throw IOException("Cancelled")
            progress[id] = if (total > 0) ((done * 100) / total).toInt().coerceIn(0, 99) else minOf(95, (done / (1024 * 1024)).toInt())
          }
        }
      }
      if (done < 1024) throw IOException("The file was empty")
      val f = File(dir(ctx), "$id.audio")
      if (!tmp.renameTo(f)) throw IOException("Couldn't save the file")
      synchronized(this) {
        val idx = index(ctx)
        idx.put(id, JSONObject().put("title", title).put("show", show).put("url", url).put("bytes", f.length()).put("at", System.currentTimeMillis()))
        saveIndex(ctx, idx)
      }
      progress.remove(id)
    } catch (e: Exception) {
      tmp.delete()
      if (id in cancelled) { progress.remove(id); errors.remove(id) }
      else { progress[id] = -1; errors[id] = (e.message ?: "Download failed").take(120) }
    } finally {
      try { conn?.disconnect() } catch (_: Exception) { }
      cancelled.remove(id)
    }
  }

  /** {files: [{id, title, show, bytes, at, position}], active: [{id, progress, error}], free_mb} */
  fun list(ctx: Context): String {
    val idx = index(ctx)
    val files = JSONArray()
    val keys = idx.keys().asSequence().toList()
    for (k in keys) {
      val o = idx.optJSONObject(k) ?: continue
      if (file(ctx, k) == null) continue
      files.put(JSONObject().put("id", k).put("title", o.optString("title")).put("show", o.optString("show"))
        .put("bytes", o.optLong("bytes")).put("at", o.optLong("at")).put("position", SoundService.position(ctx, k)))
    }
    val active = JSONArray()
    for ((k, p) in progress) active.put(JSONObject().put("id", k).put("progress", p).put("error", errors[k] ?: ""))
    return JSONObject().put("files", files).put("active", active).put("free_mb", dir(ctx).usableSpace / (1024 * 1024)).toString()
  }

  /** Removes a saved episode, or cancels / clears a download in progress or failed. */
  fun delete(ctx: Context, id: String): Boolean {
    if (!ID.matches(id)) return false
    if (progress[id]?.let { it in 0..99 } == true) cancelled.add(id)
    progress.remove(id)
    errors.remove(id)
    File(dir(ctx), "$id.audio").delete()
    File(dir(ctx), "$id.part").delete()
    synchronized(this) { val idx = index(ctx); idx.remove(id); saveIndex(ctx, idx) }
    SoundService.clearPosition(ctx, id)
    return true
  }
}
