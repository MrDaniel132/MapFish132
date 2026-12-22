package by.mapfish.depth.map

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Point
import android.view.MotionEvent
import by.mapfish.depth.model.Waypoint
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.Overlay
import java.util.Locale
import kotlin.math.hypot

class WaypointOverlay(
    private val onWaypointTap: (Waypoint) -> Unit,
    private val onMapLongPress: (GeoPoint) -> Unit
) : Overlay() {

    var waypoints: List<Waypoint> = emptyList()
    var selectedWaypointId: String? = null
    var showLabels: Boolean = true

    private val screenPoint = Point()

    private val markerStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.STROKE
        strokeWidth = 5f
    }

    private val selectedRingPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#F59E0B")
        style = Paint.Style.STROKE
        strokeWidth = 5f
    }

    private val markerFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }

    private val labelBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(215, 17, 25, 39)
        style = Paint.Style.FILL
    }

    private val labelTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textSize = 30f
        textAlign = Paint.Align.CENTER
    }

    override fun draw(canvas: Canvas, mapView: MapView, shadow: Boolean) {
        if (shadow || waypoints.isEmpty()) return
        val projection = mapView.projection

        for (wp in waypoints) {
            projection.toPixels(GeoPoint(wp.latitude, wp.longitude), screenPoint)
            val x = screenPoint.x.toFloat()
            val y = screenPoint.y.toFloat()

            markerFillPaint.color = wp.category.colorInt
            if (wp.id == selectedWaypointId) {
                canvas.drawCircle(x, y, 22f, selectedRingPaint)
            }
            canvas.drawCircle(x, y, 14f, markerFillPaint)
            canvas.drawCircle(x, y, 14f, markerStrokePaint)

            if (showLabels) {
                val depthText = wp.depthMeters?.let {
                    String.format(Locale.US, " (%.1fм)", it)
                } ?: ""
                val label = "${wp.name}$depthText"
                val textW = labelTextPaint.measureText(label)
                canvas.drawRoundRect(
                    x - textW / 2f - 12f,
                    y - 58f,
                    x + textW / 2f + 12f,
                    y - 20f,
                    10f,
                    10f,
                    labelBgPaint
                )
                canvas.drawText(label, x, y - 30f, labelTextPaint)
            }
        }
    }

    override fun onSingleTapConfirmed(e: MotionEvent, mapView: MapView): Boolean {
        val projection = mapView.projection
        for (wp in waypoints.asReversed()) {
            projection.toPixels(GeoPoint(wp.latitude, wp.longitude), screenPoint)
            if (hypot((e.x - screenPoint.x).toDouble(), (e.y - screenPoint.y).toDouble()) <= 52.0) {
                onWaypointTap(wp)
                return true
            }
        }
        return false
    }

    override fun onLongPress(e: MotionEvent, mapView: MapView): Boolean {
        val geo = mapView.projection.fromPixels(e.x.toInt(), e.y.toInt()) as GeoPoint
        onMapLongPress(geo)
        return true
    }
}
