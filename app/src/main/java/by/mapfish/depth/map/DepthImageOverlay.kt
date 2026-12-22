package by.mapfish.depth.map

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Point
import by.mapfish.depth.model.DepthLayer
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.Overlay
import kotlin.math.roundToInt

class DepthImageOverlay : Overlay() {

    private data class LoadedLayer(
        val layer: DepthLayer,
        val bitmap: Bitmap
    )

    private val loadedLayers = mutableListOf<LoadedLayer>()
    private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val matrix = Matrix()
    private val reusablePoint = Point()

    fun setLayers(items: List<Pair<DepthLayer, Bitmap?>>) {
        val incomingIds = items.map { it.first.id }.toSet()
        val iterator = loadedLayers.iterator()
        while (iterator.hasNext()) {
            val existing = iterator.next()
            if (existing.layer.id !in incomingIds) {
                existing.bitmap.recycle()
                iterator.remove()
            }
        }

        val currentById = loadedLayers.associateBy { it.layer.id }
        val updated = mutableListOf<LoadedLayer>()
        for ((layer, bmp) in items) {
            val existing = currentById[layer.id]
            val finalBmp = bmp ?: existing?.bitmap
            if (finalBmp != null && !finalBmp.isRecycled) {
                if (existing != null && existing.bitmap !== finalBmp) {
                    existing.bitmap.recycle()
                }
                updated.add(LoadedLayer(layer, finalBmp))
            }
        }
        loadedLayers.clear()
        loadedLayers.addAll(updated)
    }

    fun updateLayerVisuals(layerId: String, opacity: Float, visible: Boolean) {
        loadedLayers.firstOrNull { it.layer.id == layerId }?.layer?.let {
            it.opacity = opacity
            it.visible = visible
        }
    }

    fun clear() {
        loadedLayers.forEach { if (!it.bitmap.isRecycled) it.bitmap.recycle() }
        loadedLayers.clear()
    }

    override fun draw(canvas: Canvas, mapView: MapView, shadow: Boolean) {
        if (shadow || loadedLayers.isEmpty()) return

        val projection = mapView.projection
        for (item in loadedLayers) {
            val layer = item.layer
            val bmp = item.bitmap
            if (!layer.visible || !layer.isCalibrated || bmp.isRecycled) continue

            val pointCount = layer.controlPoints.size.coerceAtMost(4)
            val src = FloatArray(pointCount * 2)
            val dst = FloatArray(pointCount * 2)

            for (i in 0 until pointCount) {
                val cp = layer.controlPoints[i]
                src[i * 2] = (cp.imageNormX * bmp.width).toFloat()
                src[i * 2 + 1] = (cp.imageNormY * bmp.height).toFloat()

                projection.toPixels(GeoPoint(cp.latitude, cp.longitude), reusablePoint)
                dst[i * 2] = reusablePoint.x.toFloat()
                dst[i * 2 + 1] = reusablePoint.y.toFloat()
            }

            matrix.reset()
            val ok = matrix.setPolyToPoly(src, 0, dst, 0, pointCount)
            if (ok) {
                bitmapPaint.alpha = (layer.opacity.coerceIn(0f, 1f) * 255f).roundToInt()
                canvas.drawBitmap(bmp, matrix, bitmapPaint)
            }
        }
    }
}
