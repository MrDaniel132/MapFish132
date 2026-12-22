package by.mapfish.depth.map

import android.graphics.Bitmap
import android.graphics.Color
import by.mapfish.depth.model.DepthColorMode
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

object DepthColorizer {

    private data class Stop(val t: Float, val r: Int, val g: Int, val b: Int)

    private val PALETTES: Map<DepthColorMode, List<Stop>> = mapOf(
        DepthColorMode.THERMAL to listOf(
            Stop(0.00f, 254, 240, 138),
            Stop(0.25f, 251, 146, 60),
            Stop(0.50f, 234, 56, 56),
            Stop(0.74f, 159, 18, 57),
            Stop(1.00f, 76, 5, 34)
        ),
        DepthColorMode.SONAR to listOf(
            Stop(0.00f, 103, 232, 249),
            Stop(0.28f, 16, 185, 129),
            Stop(0.55f, 245, 158, 11),
            Stop(0.80f, 220, 38, 38),
            Stop(1.00f, 107, 15, 58)
        ),
        DepthColorMode.SHALLOW_ALERT to listOf(
            Stop(0.00f, 127, 29, 29),
            Stop(0.24f, 239, 68, 68),
            Stop(0.48f, 251, 146, 60),
            Stop(0.74f, 56, 189, 248),
            Stop(1.00f, 30, 58, 138)
        )
    )

    fun scorePixel(r: Int, g: Int, b: Int): Float =
        (255 - r) * 0.62f + (255 - g) * 0.38f + (b - r) * 0.35f

    private fun buildLut(mode: DepthColorMode): IntArray {
        val stops = PALETTES[mode] ?: return IntArray(256)
        val lut = IntArray(256 * 3)
        for (k in 0 until 256) {
            val t = k / 255f
            var cr = stops.last().r
            var cg = stops.last().g
            var cb = stops.last().b
            for (i in 0 until stops.size - 1) {
                val s0 = stops[i]
                val s1 = stops[i + 1]
                if (t <= s1.t) {
                    val f = (t - s0.t) / max(1e-6f, s1.t - s0.t)
                    cr = (s0.r + (s1.r - s0.r) * f).roundToInt()
                    cg = (s0.g + (s1.g - s0.g) * f).roundToInt()
                    cb = (s0.b + (s1.b - s0.b) * f).roundToInt()
                    break
                }
            }
            lut[k * 3] = cr
            lut[k * 3 + 1] = cg
            lut[k * 3 + 2] = cb
        }
        return lut
    }

    fun recolor(source: Bitmap, mode: DepthColorMode): Bitmap {
        if (mode == DepthColorMode.ORIGINAL) return source

        val w = source.width
        val h = source.height
        val total = w * h
        val pixels = IntArray(total)
        source.getPixels(pixels, 0, w, 0, 0, w, h)

        val samples = FloatArray(total / 8 + 1)
        var sampleCount = 0
        var i = 0
        while (i < total) {
            val px = pixels[i]
            val a = (px ushr 24) and 0xFF
            if (a >= 30) {
                val r = (px ushr 16) and 0xFF
                val g = (px ushr 8) and 0xFF
                val b = px and 0xFF
                val lum = 0.299f * r + 0.587f * g + 0.114f * b
                if (!(lum < 100f && (b - r) < 60)) {
                    samples[sampleCount++] = scorePixel(r, g, b)
                }
            }
            i += 8
        }

        var lo = 94f
        var hi = 242f
        if (sampleCount > 50) {
            val trimmed = samples.copyOf(sampleCount)
            trimmed.sort()
            lo = trimmed[(sampleCount * 0.04f).toInt()]
            hi = trimmed[(sampleCount * 0.97f).toInt()]
        }
        val span = max(10f, hi - lo)
        val lut = buildLut(mode)

        for (idx in 0 until total) {
            val px = pixels[idx]
            val a = (px ushr 24) and 0xFF
            if (a < 10) continue

            val r = (px ushr 16) and 0xFF
            val g = (px ushr 8) and 0xFF
            val b = px and 0xFF

            val score = scorePixel(r, g, b)
            val normIdx = min(255, max(0, (((score - lo) / span) * 255f).roundToInt()))
            var nr = lut[normIdx * 3]
            var ng = lut[normIdx * 3 + 1]
            var nb = lut[normIdx * 3 + 2]

            val lum = 0.299f * r + 0.587f * g + 0.114f * b
            if (lum < 105f && (b - r) < 60) {
                nr = (nr * 0.28f + 18f).roundToInt()
                ng = (ng * 0.28f + 18f).roundToInt()
                nb = (nb * 0.28f + 18f).roundToInt()
            }
            pixels[idx] = Color.argb(a, nr, ng, nb)
        }

        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        out.setPixels(pixels, 0, w, 0, 0, w, h)
        return out
    }
}
