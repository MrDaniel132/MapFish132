package by.mapfish.depth.model

data class ControlPoint(
    val id: String,
    val imageNormX: Double,
    val imageNormY: Double,
    val latitude: Double,
    val longitude: Double
)

enum class DepthColorMode(val shortLabel: String, val fullLabel: String) {
    ORIGINAL("Ориг.", "Оригинал"),
    THERMAL("Бордо", "Бордо-Оранж (Ямы)"),
    SONAR("Эхолот", "Эхолот"),
    SHALLOW_ALERT("Мель", "Мель красным")
}

data class DepthLayer(
    val id: String,
    val name: String,
    val imageFileName: String,
    val imageWidth: Int,
    val imageHeight: Int,
    var opacity: Float = 0.72f,
    var visible: Boolean = true,
    var colorMode: DepthColorMode = DepthColorMode.ORIGINAL,
    val controlPoints: MutableList<ControlPoint> = mutableListOf(),
    val createdAt: Long = System.currentTimeMillis()
) {
    val isCalibrated: Boolean
        get() = controlPoints.size >= 2
}

enum class WaypointCategory(val label: String, val colorInt: Int) {
    HOLE("Яма", 0xFF00B4D8.toInt()),
    DROPOFF("Бровка", 0xFFF59E0B.toInt()),
    SNAG("Коряга", 0xFFEF4444.toInt()),
    SPOT("Точка", 0xFF22C55E.toInt()),
    LAUNCH("Спуск", 0xFFA855F7.toInt())
}

data class Waypoint(
    val id: String,
    val name: String,
    val category: WaypointCategory,
    val depthMeters: Double?,
    val note: String,
    val latitude: Double,
    val longitude: Double,
    val createdAt: Long = System.currentTimeMillis()
)

enum class BaseMapType(val label: String) {
    SATELLITE("Спутник"),
    OSM("Схема"),
    TOPO("Топо")
}
