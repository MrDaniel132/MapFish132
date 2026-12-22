package by.mapfish.depth.map

import by.mapfish.depth.model.ControlPoint
import java.util.Locale
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

object GeoMath {
    private const val EARTH_RADIUS_METERS = 6_371_008.8

    fun distanceMeters(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val dLat = Math.toRadians(lat2 - lat1)
        val dLon = Math.toRadians(lon2 - lon1)
        val rLat1 = Math.toRadians(lat1)
        val rLat2 = Math.toRadians(lat2)

        val a = sin(dLat / 2).pow(2) + cos(rLat1) * cos(rLat2) * sin(dLon / 2).pow(2)
        val c = 2 * asin(sqrt(a.coerceIn(0.0, 1.0)))
        return EARTH_RADIUS_METERS * c
    }

    fun bearingDegrees(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Float {
        val rLat1 = Math.toRadians(lat1)
        val rLat2 = Math.toRadians(lat2)
        val dLon = Math.toRadians(lon2 - lon1)

        val y = sin(dLon) * cos(rLat2)
        val x = cos(rLat1) * sin(rLat2) - sin(rLat1) * cos(rLat2) * cos(dLon)
        val deg = Math.toDegrees(atan2(y, x))
        return (((deg % 360.0) + 360.0) % 360.0).toFloat()
    }

    fun formatCoords(lat: Double, lon: Double): String {
        val latDir = if (lat >= 0) "N" else "S"
        val lonDir = if (lon >= 0) "E" else "W"
        return String.format(
            Locale.US,
            "%.6f° %s, %.6f° %s",
            abs(lat),
            latDir,
            abs(lon),
            lonDir
        )
    }

    fun formatDistance(meters: Double): String {
        return if (meters < 1000.0) {
            String.format(Locale.US, "%.0f м", meters)
        } else {
            String.format(Locale.US, "%.2f км", meters / 1000.0)
        }
    }

    /**
     * Checks geometric quality of calibration control points so the user avoids
     * placing points too close together or collinearly. Returns null if geometry is good.
     */
    fun validateCalibrationGeometry(points: List<ControlPoint>): String? {
        if (points.size < 2) {
            return "Добавьте минимум 2 опорные точки (лучше 3–4 по разным краям водоёма)"
        }
        for (i in points.indices) {
            for (j in i + 1 until points.size) {
                val imgDist = sqrt(
                    (points[i].imageNormX - points[j].imageNormX).pow(2) +
                        (points[i].imageNormY - points[j].imageNormY).pow(2)
                )
                val geoDist = distanceMeters(
                    points[i].latitude, points[i].longitude,
                    points[j].latitude, points[j].longitude
                )
                if (imgDist < 0.03) {
                    return "Точки ${i + 1} и ${j + 1} слишком близко на картинке — разнесите их по разным краям"
                }
                if (geoDist < 15.0) {
                    return "Точки ${i + 1} и ${j + 1} слишком близко на карте (< 15 м)"
                }
            }
        }
        if (points.size >= 3) {
            // Check normalized triangle area of first 3 points to detect collinear points.
            val p1 = points[0]
            val p2 = points[1]
            val p3 = points[2]
            val area2 = abs(
                (p2.imageNormX - p1.imageNormX) * (p3.imageNormY - p1.imageNormY) -
                    (p3.imageNormX - p1.imageNormX) * (p2.imageNormY - p1.imageNormY)
            )
            if (area2 < 0.005) {
                return "Первые 3 точки лежат почти на одной прямой — выберите точку в стороне"
            }
        }
        return null
    }
}
