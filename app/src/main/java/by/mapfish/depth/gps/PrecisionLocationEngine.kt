package by.mapfish.depth.gps

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.GnssStatus
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import by.mapfish.depth.map.GeoMath
import kotlin.math.abs

data class GnssSnapshot(
    val latitude: Double,
    val longitude: Double,
    val accuracyMeters: Float,
    val speedMps: Float,
    val bearingDeg: Float,
    val hasBearing: Boolean,
    val altitudeMeters: Double,
    val satellitesVisible: Int,
    val satellitesUsed: Int,
    val constellations: String,
    val isMock: Boolean,
    val isFiltered: Boolean,
    val timestampMs: Long
)

/**
 * Adaptive 2D accuracy-weighted smoother for GNSS coordinates.
 * Reduces stationary GPS drift while preserving instant response when moving.
 */
class GeoLocationSmoother {
    private var hasState = false
    private var filteredLat = 0.0
    private var filteredLon = 0.0
    private var filteredAcc = 999f
    private var lastUpdateMs = 0L

    fun reset() {
        hasState = false
        filteredAcc = 999f
        lastUpdateMs = 0L
    }

    fun update(
        lat: Double,
        lon: Double,
        accuracy: Float,
        speedMps: Float,
        timestampMs: Long,
        smoothingEnabled: Boolean
    ): Triple<Double, Double, Float> {
        val safeAcc = accuracy.coerceAtLeast(0.5f)
        if (!smoothingEnabled || !hasState) {
            hasState = true
            filteredLat = lat
            filteredLon = lon
            filteredAcc = safeAcc
            lastUpdateMs = timestampMs
            return Triple(lat, lon, safeAcc)
        }

        val ageMs = timestampMs - lastUpdateMs
        // Reject sudden low-accuracy spikes when a recent accurate fix exists.
        if (ageMs < 10_000L && filteredAcc < 12f && safeAcc > 45f) {
            return Triple(filteredLat, filteredLon, filteredAcc)
        }

        val dist = GeoMath.distanceMeters(filteredLat, filteredLon, lat, lon)
        // If signal jumped far or boat is moving noticeably, adapt faster without lag.
        val alpha = when {
            ageMs > 12_000L -> 1.0
            dist > maxOf(safeAcc * 1.6, 5.0) -> 0.85
            speedMps >= 1.2f -> 0.78
            speedMps >= 0.5f -> 0.55
            else -> {
                // Stationary / slow drift: weight by accuracy ratio.
                val ratio = (filteredAcc / (filteredAcc + safeAcc)).toDouble()
                ratio.coerceIn(0.20, 0.55)
            }
        }

        filteredLat += alpha * (lat - filteredLat)
        filteredLon += alpha * (lon - filteredLon)
        filteredAcc = (filteredAcc + alpha.toFloat() * (safeAcc - filteredAcc)).coerceAtLeast(0.5f)
        lastUpdateMs = timestampMs
        return Triple(filteredLat, filteredLon, filteredAcc)
    }
}

class PrecisionLocationEngine(
    context: Context,
    private val onLocationUpdate: (GnssSnapshot) -> Unit,
    private val onCompassUpdate: (Float) -> Unit
) {
    private val locationManager = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    private val sensorManager = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val rotationSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)

    private val smoother = GeoLocationSmoother()
    var smoothingEnabled: Boolean = true
        set(value) {
            field = value
            if (!value) smoother.reset()
        }
    var gpsIntervalMs: Long = 500L

    private var satVisible = 0
    private var satUsed = 0
    private var constellations = ""
    private var hasRecentGpsFix = false
    private var lastGpsFixMs = 0L
    private var lastCompassAzimuth = 0f

    private val gnssCallback = object : GnssStatus.Callback() {
        override fun onSatelliteStatusChanged(status: GnssStatus) {
            var visible = 0
            var used = 0
            val activeSystems = linkedSetOf<String>()
            for (i in 0 until status.satelliteCount) {
                visible++
                if (status.usedInFix(i)) {
                    used++
                    when (status.getConstellationType(i)) {
                        GnssStatus.CONSTELLATION_GPS -> activeSystems.add("GPS")
                        GnssStatus.CONSTELLATION_GLONASS -> activeSystems.add("GLO")
                        GnssStatus.CONSTELLATION_GALILEO -> activeSystems.add("GAL")
                        GnssStatus.CONSTELLATION_BEIDOU -> activeSystems.add("BDS")
                        GnssStatus.CONSTELLATION_QZSS -> activeSystems.add("QZSS")
                    }
                }
            }
            satVisible = visible
            satUsed = used
            constellations = activeSystems.joinToString("+")
        }
    }

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            val now = System.currentTimeMillis()
            val isGpsProvider = location.provider == LocationManager.GPS_PROVIDER
            if (isGpsProvider) {
                hasRecentGpsFix = true
                lastGpsFixMs = now
            } else if (hasRecentGpsFix && (now - lastGpsFixMs) < 15_000L) {
                // Never degrade a live GPS fix with coarse network location.
                return
            }

            val rawAcc = if (location.hasAccuracy()) location.accuracy else 25f
            val speed = if (location.hasSpeed()) location.speed else 0f
            val (lat, lon, acc) = smoother.update(
                lat = location.latitude,
                lon = location.longitude,
                accuracy = rawAcc,
                speedMps = speed,
                timestampMs = now,
                smoothingEnabled = smoothingEnabled
            )

            val isMock = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                location.isMock
            } else {
                @Suppress("DEPRECATION")
                location.isFromMockProvider
            }

            val useGpsBearing = location.hasBearing() && speed >= 0.7f
            val heading = if (useGpsBearing) location.bearing else lastCompassAzimuth

            onLocationUpdate(
                GnssSnapshot(
                    latitude = lat,
                    longitude = lon,
                    accuracyMeters = acc,
                    speedMps = speed,
                    bearingDeg = heading,
                    hasBearing = useGpsBearing || rotationSensor != null,
                    altitudeMeters = if (location.hasAltitude()) location.altitude else 0.0,
                    satellitesVisible = satVisible,
                    satellitesUsed = satUsed,
                    constellations = constellations,
                    isMock = isMock,
                    isFiltered = smoothingEnabled,
                    timestampMs = now
                )
            )
        }

        @Deprecated("Deprecated in Android API 29")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
    }

    private val sensorListener = object : SensorEventListener {
        private val rotationMatrix = FloatArray(9)
        private val orientationAngles = FloatArray(3)

        override fun onSensorChanged(event: SensorEvent) {
            if (event.sensor.type != Sensor.TYPE_ROTATION_VECTOR) return
            SensorManager.getRotationMatrixFromVector(rotationMatrix, event.values)
            SensorManager.getOrientation(rotationMatrix, orientationAngles)
            val rawDeg = ((Math.toDegrees(orientationAngles[0].toDouble()) + 360.0) % 360.0).toFloat()
            val diff = ((rawDeg - lastCompassAzimuth + 540f) % 360f) - 180f
            if (abs(diff) >= 1.5f) {
                lastCompassAzimuth = (lastCompassAzimuth + diff * 0.35f + 360f) % 360f
                onCompassUpdate(lastCompassAzimuth)
            }
        }

        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
    }

    @SuppressLint("MissingPermission")
    fun start() {
        stop()
        if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            locationManager.requestLocationUpdates(
                LocationManager.GPS_PROVIDER,
                gpsIntervalMs,
                0f,
                locationListener,
                Looper.getMainLooper()
            )
        }
        if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
            locationManager.requestLocationUpdates(
                LocationManager.NETWORK_PROVIDER,
                2000L,
                5f,
                locationListener,
                Looper.getMainLooper()
            )
        }
        locationManager.registerGnssStatusCallback(gnssCallback, Handler(Looper.getMainLooper()))
        rotationSensor?.let {
            sensorManager.registerListener(sensorListener, it, SensorManager.SENSOR_DELAY_UI)
        }

        // Seed initial last known GPS fix if recent.
        locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER)?.let { last ->
            if (System.currentTimeMillis() - last.time < 5 * 60_000L) {
                locationListener.onLocationChanged(last)
            }
        }
    }

    fun stop() {
        try {
            locationManager.removeUpdates(locationListener)
        } catch (_: Exception) {
        }
        try {
            locationManager.unregisterGnssStatusCallback(gnssCallback)
        } catch (_: Exception) {
        }
        sensorManager.unregisterListener(sensorListener)
    }

    fun isGpsEnabled(): Boolean =
        locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)
}
