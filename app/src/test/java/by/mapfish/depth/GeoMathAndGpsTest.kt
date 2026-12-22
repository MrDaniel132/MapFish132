package by.mapfish.depth

import by.mapfish.depth.gps.GeoLocationSmoother
import by.mapfish.depth.map.DepthColorizer
import by.mapfish.depth.map.GeoMath
import by.mapfish.depth.map.MapSearchHelper
import by.mapfish.depth.model.ControlPoint
import by.mapfish.depth.model.DepthLayer
import by.mapfish.depth.model.Waypoint
import by.mapfish.depth.model.WaypointCategory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GeoMathAndGpsTest {

    @Test
    fun distanceAndBearingAreAccurate() {
        // Minsk center to Zaslavl Reservoir (~15 km NW)
        val dist = GeoMath.distanceMeters(53.9023, 27.5619, 53.9880, 27.3500)
        assertTrue("Expected ~16.8 km, got $dist", dist in 15_000.0..18_500.0)

        val bearing = GeoMath.bearingDegrees(53.9023, 27.5619, 53.9880, 27.3500)
        assertTrue("Expected NW bearing ~304 deg, got $bearing", bearing in 295f..315f)
    }

    @Test
    fun calibrationValidationRejectsTooCloseOrCollinear() {
        val good = listOf(
            ControlPoint("1", 0.1, 0.1, 53.95, 27.30),
            ControlPoint("2", 0.9, 0.1, 53.95, 27.36),
            ControlPoint("3", 0.9, 0.9, 53.91, 27.36),
            ControlPoint("4", 0.1, 0.9, 53.91, 27.30)
        )
        assertNull(GeoMath.validateCalibrationGeometry(good))

        val tooClose = listOf(
            ControlPoint("1", 0.1, 0.1, 53.95, 27.30),
            ControlPoint("2", 0.11, 0.11, 53.95, 27.30005)
        )
        assertNotNull(GeoMath.validateCalibrationGeometry(tooClose))

        val collinear = listOf(
            ControlPoint("1", 0.1, 0.1, 53.95, 27.30),
            ControlPoint("2", 0.5, 0.5, 53.93, 27.33),
            ControlPoint("3", 0.9, 0.9, 53.91, 27.36)
        )
        assertNotNull(GeoMath.validateCalibrationGeometry(collinear))
    }

    @Test
    fun smootherRejectsLowAccuracySpike() {
        val smoother = GeoLocationSmoother()
        val (lat1, lon1, acc1) = smoother.update(53.95, 27.35, 3.0f, 0.1f, 1000L, true)
        assertEquals(53.95, lat1, 1e-6)
        assertEquals(27.35, lon1, 1e-6)
        assertEquals(3.0f, acc1, 0.01f)

        // Sudden 80m degraded spike within 2 seconds should be ignored.
        val (lat2, lon2, _) = smoother.update(53.96, 27.36, 80.0f, 0.2f, 3000L, true)
        assertEquals(53.95, lat2, 1e-6)
        assertEquals(27.35, lon2, 1e-6)
    }

    @Test
    fun coordinateParsingAndLocalSearchWork() {
        val parsed1 = MapSearchHelper.parseCoordinates("54.8567, 26.7543")
        assertNotNull(parsed1)
        assertEquals(54.8567, parsed1!!.first, 1e-4)
        assertEquals(26.7543, parsed1.second, 1e-4)

        val parsed2 = MapSearchHelper.parseCoordinates("53.9542° N, 27.4310° E")
        assertNotNull(parsed2)
        assertEquals(53.9542, parsed2!!.first, 1e-4)

        assertNull(MapSearchHelper.parseCoordinates("Нарочь"))
        assertNull(MapSearchHelper.parseCoordinates("95.0, 27.0"))

        val layers = listOf(
            DepthLayer(
                id = "l1",
                name = "Озеро Нарочь",
                imageFileName = "naroch.png",
                imageWidth = 1000,
                imageHeight = 1000,
                controlPoints = mutableListOf(
                    ControlPoint("c1", 0.1, 0.1, 54.85, 26.72),
                    ControlPoint("c2", 0.9, 0.9, 54.82, 26.80)
                )
            )
        )
        val waypoints = listOf(
            Waypoint("w1", "Яма у косы", WaypointCategory.HOLE, 11.5, "", 54.84, 26.75)
        )
        val hits = MapSearchHelper.searchLocal("нароч", layers, waypoints)
        assertEquals(1, hits.size)
        assertEquals("Озеро Нарочь", hits[0].title)
    }

    @Test
    fun nominatimJsonParsesWaterBody() {
        val json = """
            [
              {
                "lat": "54.8564",
                "lon": "26.7621",
                "name": "Нарочь",
                "display_name": "Нарочь, Мядельский район, Минская область, Беларусь",
                "category": "water",
                "type": "lake"
              }
            ]
        """.trimIndent()
        val res = MapSearchHelper.parseNominatimJson(json)
        assertEquals(1, res.size)
        assertEquals("Нарочь", res[0].title)
        assertEquals("ВОДА", res[0].badge)
        assertEquals(54.8564, res[0].latitude, 1e-4)
    }

    @Test
    fun depthColorizerScoresDeepHigherThanShallow() {
        val shallow = DepthColorizer.scorePixel(170, 222, 245)
        val deep = DepthColorizer.scorePixel(22, 95, 195)
        assertTrue("Deep blue must score higher than shallow cyan", deep > shallow + 80f)
    }
}
