package by.mapfish.depth.map

import by.mapfish.depth.model.DepthLayer
import by.mapfish.depth.model.Waypoint
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

data class SearchResult(
    val title: String,
    val subtitle: String,
    val latitude: Double,
    val longitude: Double,
    val zoom: Double,
    val badge: String
)

object MapSearchHelper {

    private val COORD_REGEX = Regex(
        """^\s*([-+]?\d{1,2}(?:[.,]\d+)?)\s*°?\s*([NSns])?\s*[,;\s]+\s*([-+]?\d{1,3}(?:[.,]\d+)?)\s*°?\s*([EWew])?\s*$"""
    )

    fun parseCoordinates(raw: String): Pair<Double, Double>? {
        val match = COORD_REGEX.matchEntire(raw.trim()) ?: return null
        var lat = match.groupValues[1].replace(',', '.').toDoubleOrNull() ?: return null
        val latHem = match.groupValues[2].uppercase()
        var lon = match.groupValues[3].replace(',', '.').toDoubleOrNull() ?: return null
        val lonHem = match.groupValues[4].uppercase()

        if (latHem == "S") lat = -kotlin.math.abs(lat)
        if (lonHem == "W") lon = -kotlin.math.abs(lon)

        if (lat !in -90.0..90.0 || lon !in -180.0..180.0) return null
        return lat to lon
    }

    fun searchLocal(
        query: String,
        layers: List<DepthLayer>,
        waypoints: List<Waypoint>
    ): List<SearchResult> {
        val q = query.trim().lowercase()
        val results = mutableListOf<SearchResult>()

        parseCoordinates(query)?.let { (lat, lon) ->
            results.add(
                SearchResult(
                    title = GeoMath.formatCoords(lat, lon),
                    subtitle = "Прямой переход по координатам",
                    latitude = lat,
                    longitude = lon,
                    zoom = 15.5,
                    badge = "GPS"
                )
            )
        }

        if (q.isEmpty()) return results

        layers.filter { it.isCalibrated && it.name.lowercase().contains(q) }.forEach { layer ->
            val cp = layer.controlPoints.first()
            results.add(
                SearchResult(
                    title = layer.name,
                    subtitle = "Ваша карта глубин (${layer.controlPoints.size} т.)",
                    latitude = cp.latitude,
                    longitude = cp.longitude,
                    zoom = 13.5,
                    badge = "ГЛУБИНЫ"
                )
            )
        }

        waypoints.filter {
            it.name.lowercase().contains(q) ||
                it.category.label.lowercase().contains(q) ||
                it.note.lowercase().contains(q)
        }.forEach { wp ->
            val depthPart = wp.depthMeters?.let { " • ${it} м" } ?: ""
            results.add(
                SearchResult(
                    title = wp.name,
                    subtitle = "${wp.category.label}$depthPart • ${GeoMath.formatCoords(wp.latitude, wp.longitude)}",
                    latitude = wp.latitude,
                    longitude = wp.longitude,
                    zoom = 16.0,
                    badge = "ТОЧКА"
                )
            )
        }

        return results
    }

    fun searchOnline(query: String): List<SearchResult> {
        val trimmed = query.trim()
        if (trimmed.length < 2) return emptyList()
        val encoded = URLEncoder.encode(trimmed, "UTF-8")

        // Prioritize Belarus lakes, rivers, and settlements; fallback globally if empty.
        val byResults = fetchNominatim(
            "https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=by&accept-language=ru&limit=12&q=$encoded"
        )
        if (byResults.isNotEmpty()) return byResults

        return fetchNominatim(
            "https://nominatim.openstreetmap.org/search?format=jsonv2&accept-language=ru&limit=8&q=$encoded"
        )
    }

    private fun fetchNominatim(urlStr: String): List<SearchResult> {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 7000
            readTimeout = 7000
            setRequestProperty("User-Agent", "MapFishBY/1.0 (personal-android-fishing-app)")
            setRequestProperty("Accept", "application/json")
        }
        return try {
            if (conn.responseCode !in 200..299) return emptyList()
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            parseNominatimJson(body)
        } finally {
            conn.disconnect()
        }
    }

    internal fun parseNominatimJson(jsonText: String): List<SearchResult> {
        val arr = JSONArray(jsonText)
        val out = mutableListOf<SearchResult>()
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            val lat = obj.optString("lat").toDoubleOrNull() ?: continue
            val lon = obj.optString("lon").toDoubleOrNull() ?: continue
            val display = obj.optString("display_name", "")
            val shortName = obj.optString("name", "").ifBlank {
                display.substringBefore(",").trim()
            }
            val category = obj.optString("category", "")
            val type = obj.optString("type", "")
            val zoom = when {
                category == "water" || type == "water" || type == "lake" || type == "reservoir" -> 13.5
                type == "river" || type == "stream" -> 13.5
                type == "city" || type == "town" -> 12.0
                else -> 14.5
            }
            val badge = when {
                category == "water" || type in listOf("water", "lake", "reservoir", "river", "pond") -> "ВОДА"
                else -> "КАРТА"
            }
            out.add(
                SearchResult(
                    title = shortName,
                    subtitle = display,
                    latitude = lat,
                    longitude = lon,
                    zoom = zoom,
                    badge = badge
                )
            )
        }
        return out
    }
}
