package by.mapfish.depth.map

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Point
import by.mapfish.depth.gps.GnssSnapshot
import by.mapfish.depth.model.Waypoint
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.Overlay

class UserGpsOverlay : Overlay() {

    var snapshot: GnssSnapshot? = null
    var compassHeadingDeg: Float = 0f
    var targetWaypoint: Waypoint? = null
    var showAccuracyCircle: Boolean = true

    private val userScreenPoint = Point()
    private val targetScreenPoint = Point()
    private val arrowPath = Path()

    private val accuracyFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(44, 0, 180, 216)
        style = Paint.Style.FILL
    }

    private val accuracyStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(190, 0, 180, 216)
        style = Paint.Style.STROKE
        strokeWidth = 3f
    }

    private val arrowHaloPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.FILL_AND_STROKE
        strokeWidth = 6f
        strokeJoin = Paint.Join.ROUND
    }

    private val arrowFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#00B4D8")
        style = Paint.Style.FILL
    }

    private val navLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#F59E0B")
        style = Paint.Style.STROKE
        strokeWidth = 5f
        pathEffect = DashPathEffect(floatArrayOf(18f, 12f), 0f)
    }

    private val navBadgePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(220, 17, 25, 39)
        style = Paint.Style.FILL
    }

    private val navTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#FCD34D")
        textSize = 34f
        textAlign = Paint.Align.CENTER
        isFakeBoldText = true
    }

    override fun draw(canvas: Canvas, mapView: MapView, shadow: Boolean) {
        if (shadow) return
        val gps = snapshot ?: return

        val projection = mapView.projection
        val userGeo = GeoPoint(gps.latitude, gps.longitude)
        projection.toPixels(userGeo, userScreenPoint)

        // Draw navigation line to active fishing waypoint if selected.
        targetWaypoint?.let { wp ->
            projection.toPixels(GeoPoint(wp.latitude, wp.longitude), targetScreenPoint)
            canvas.drawLine(
                userScreenPoint.x.toFloat(),
                userScreenPoint.y.toFloat(),
                targetScreenPoint.x.toFloat(),
                targetScreenPoint.y.toFloat(),
                navLinePaint
            )
            val dist = GeoMath.distanceMeters(gps.latitude, gps.longitude, wp.latitude, wp.longitude)
            val label = GeoMath.formatDistance(dist)
            val midX = (userScreenPoint.x + targetScreenPoint.x) / 2f
            val midY = (userScreenPoint.y + targetScreenPoint.y) / 2f
            val textW = navTextPaint.measureText(label)
            canvas.drawRoundRect(
                midX - textW / 2f - 16f,
                midY - 34f,
                midX + textW / 2f + 16f,
                midY + 12f,
                14f,
                14f,
                navBadgePaint
            )
            canvas.drawText(label, midX, midY, navTextPaint)
        }

        // Draw GPS accuracy circle scaled accurately to meters.
        if (showAccuracyCircle) {
            val radiusPx = projection.metersToPixels(gps.accuracyMeters)
                .coerceAtLeast(10f)
            canvas.drawCircle(
                userScreenPoint.x.toFloat(),
                userScreenPoint.y.toFloat(),
                radiusPx,
                accuracyFillPaint
            )
            canvas.drawCircle(
                userScreenPoint.x.toFloat(),
                userScreenPoint.y.toFloat(),
                radiusPx,
                accuracyStrokePaint
            )
        }

        // Draw directional arrow/boat marker rotated to heading.
        val heading = if (gps.speedMps >= 0.7f && gps.hasBearing) gps.bearingDeg else compassHeadingDeg
        canvas.save()
        canvas.translate(userScreenPoint.x.toFloat(), userScreenPoint.y.toFloat())
        canvas.rotate(heading)

        arrowPath.reset()
        arrowPath.moveTo(0f, -26f)
        arrowPath.lineTo(18f, 20f)
        arrowPath.lineTo(0f, 11f)
        arrowPath.lineTo(-18f, 20f)
        arrowPath.close()

        canvas.drawPath(arrowPath, arrowHaloPaint)
        canvas.drawPath(arrowPath, arrowFillPaint)
        canvas.restore()
    }
}
