package by.mapfish.depth.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import by.mapfish.depth.map.DepthColorizer
import by.mapfish.depth.model.BaseMapType
import by.mapfish.depth.model.ControlPoint
import by.mapfish.depth.model.DepthColorMode
import by.mapfish.depth.model.DepthLayer
import by.mapfish.depth.model.Waypoint
import by.mapfish.depth.model.WaypointCategory
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import kotlin.math.max
import kotlin.math.roundToInt

class AppRepository(private val context: Context) {

    private val layersFile = File(context.filesDir, "depth_layers.json")
    private val waypointsFile = File(context.filesDir, "waypoints.json")
    private val imagesDir = File(context.filesDir, "depth_images").apply { mkdirs() }
    private val prefs = context.getSharedPreferences("mapfish_prefs", Context.MODE_PRIVATE)

    companion object {
        // Safe texture size across all Android GPUs while preserving crisp depth contours.
        private const val MAX_IMAGE_DIM = 2048
    }

    fun getBaseMapType(): BaseMapType {
        val raw = prefs.getString("base_map_type", BaseMapType.SATELLITE.name)
        return BaseMapType.entries.firstOrNull { it.name == raw } ?: BaseMapType.SATELLITE
    }

    fun setBaseMapType(type: BaseMapType) {
        prefs.edit().putString("base_map_type", type.name).apply()
    }

    fun isGpsSmoothingEnabled(): Boolean = prefs.getBoolean("gps_smoothing", true)

    fun setGpsSmoothingEnabled(enabled: Boolean) {
        prefs.edit().putBoolean("gps_smoothing", enabled).apply()
    }

    fun getGpsIntervalMs(): Long = prefs.getLong("gps_interval_ms", 500L)

    fun setGpsIntervalMs(intervalMs: Long) {
        prefs.edit().putLong("gps_interval_ms", intervalMs).apply()
    }

    fun isKeepScreenOn(): Boolean = prefs.getBoolean("keep_screen_on", true)

    fun setKeepScreenOn(enabled: Boolean) {
        prefs.edit().putBoolean("keep_screen_on", enabled).apply()
    }

    fun isShowAccuracyCircle(): Boolean = prefs.getBoolean("show_accuracy_circle", true)

    fun setShowAccuracyCircle(enabled: Boolean) {
        prefs.edit().putBoolean("show_accuracy_circle", enabled).apply()
    }

    fun isShowWaypointLabels(): Boolean = prefs.getBoolean("show_waypoint_labels", true)

    fun setShowWaypointLabels(enabled: Boolean) {
        prefs.edit().putBoolean("show_waypoint_labels", enabled).apply()
    }

    fun getTileCacheDir(): File = File(context.filesDir, "osmdroid_tiles")

    fun getTileCacheSizeBytes(): Long = folderSize(getTileCacheDir())

    fun clearTileCache() {
        val dir = getTileCacheDir()
        if (dir.exists()) {
            dir.listFiles()?.forEach { it.deleteRecursively() }
        }
    }

    private fun folderSize(file: File): Long {
        if (!file.exists()) return 0L
        if (file.isFile) return file.length()
        return file.listFiles()?.sumOf { folderSize(it) } ?: 0L
    }

    fun loadLayers(): MutableList<DepthLayer> {
        val list = if (layersFile.exists()) {
            try {
                val arr = JSONArray(layersFile.readText())
                val parsed = mutableListOf<DepthLayer>()
                for (i in 0 until arr.length()) {
                    val obj = arr.getJSONObject(i)
                    val cpArr = obj.optJSONArray("controlPoints") ?: JSONArray()
                    val cps = mutableListOf<ControlPoint>()
                    for (j in 0 until cpArr.length()) {
                        val cpObj = cpArr.getJSONObject(j)
                        cps.add(
                            ControlPoint(
                                id = cpObj.getString("id"),
                                imageNormX = cpObj.getDouble("imageNormX"),
                                imageNormY = cpObj.getDouble("imageNormY"),
                                latitude = cpObj.getDouble("latitude"),
                                longitude = cpObj.getDouble("longitude")
                            )
                        )
                    }
                    val modeName = obj.optString("colorMode", DepthColorMode.ORIGINAL.name)
                    val mode = DepthColorMode.entries.firstOrNull { it.name == modeName }
                        ?: DepthColorMode.ORIGINAL
                    parsed.add(
                        DepthLayer(
                            id = obj.getString("id"),
                            name = obj.getString("name"),
                            imageFileName = obj.getString("imageFileName"),
                            imageWidth = obj.getInt("imageWidth"),
                            imageHeight = obj.getInt("imageHeight"),
                            opacity = obj.optDouble("opacity", 0.72).toFloat(),
                            visible = obj.optBoolean("visible", true),
                            colorMode = mode,
                            controlPoints = cps,
                            createdAt = obj.optLong("createdAt", System.currentTimeMillis())
                        )
                    )
                }
                parsed
            } catch (_: Exception) {
                mutableListOf()
            }
        } else {
            mutableListOf()
        }

        if (!prefs.getBoolean("vileyka_seeded_v1", false) &&
            list.none { it.id == "builtin-vileyka-1" }
        ) {
            seedBuiltInVileykaLayer()?.let { vileyka ->
                list.add(0, vileyka)
                saveLayers(list)
            }
            prefs.edit().putBoolean("vileyka_seeded_v1", true).apply()
        }
        return list
    }

    private fun seedBuiltInVileykaLayer(): DepthLayer? {
        return try {
            val fileName = "builtin-vileyka-1.png"
            val outFile = File(imagesDir, fileName)
            context.assets.open("maps/vileyka.png").use { input ->
                FileOutputStream(outFile).use { output ->
                    input.copyTo(output)
                }
            }
            DepthLayer(
                id = "builtin-vileyka-1",
                name = "Вилейское вдхр. (1:50 000)",
                imageFileName = fileName,
                imageWidth = 2048,
                imageHeight = 1646,
                opacity = 0.78f,
                visible = true,
                colorMode = DepthColorMode.THERMAL,
                controlPoints = mutableListOf(
                    ControlPoint("v-nw", 0.0, 0.0, 54.5596866, 26.9625589),
                    ControlPoint("v-ne", 1.0, 0.0, 54.5596866, 27.3107837),
                    ControlPoint("v-se", 1.0, 1.0, 54.3970471, 27.3107837),
                    ControlPoint("v-sw", 0.0, 1.0, 54.3970471, 26.9625589)
                )
            )
        } catch (_: Exception) {
            null
        }
    }

    fun saveLayers(layers: List<DepthLayer>) {
        val arr = JSONArray()
        layers.forEach { layer ->
            val cpArr = JSONArray()
            layer.controlPoints.forEach { cp ->
                cpArr.put(
                    JSONObject().apply {
                        put("id", cp.id)
                        put("imageNormX", cp.imageNormX)
                        put("imageNormY", cp.imageNormY)
                        put("latitude", cp.latitude)
                        put("longitude", cp.longitude)
                    }
                )
            }
            arr.put(
                JSONObject().apply {
                    put("id", layer.id)
                    put("name", layer.name)
                    put("imageFileName", layer.imageFileName)
                    put("imageWidth", layer.imageWidth)
                    put("imageHeight", layer.imageHeight)
                    put("opacity", layer.opacity.toDouble())
                    put("visible", layer.visible)
                    put("colorMode", layer.colorMode.name)
                    put("controlPoints", cpArr)
                    put("createdAt", layer.createdAt)
                }
            )
        }
        layersFile.writeText(arr.toString(2))
    }

    fun getLayerImageFile(layer: DepthLayer): File = File(imagesDir, layer.imageFileName)

    fun loadLayerBitmap(layer: DepthLayer, applyColorMode: Boolean = true): Bitmap? {
        val file = getLayerImageFile(layer)
        if (!file.exists()) return null
        val raw = BitmapFactory.decodeFile(file.absolutePath) ?: return null
        if (!applyColorMode || layer.colorMode == DepthColorMode.ORIGINAL) return raw
        val recolored = DepthColorizer.recolor(raw, layer.colorMode)
        if (recolored !== raw) raw.recycle()
        return recolored
    }

    /**
     * Imports an image picked by the user, downsampling safely if oversized so
     * hardware-accelerated Canvas drawing never exceeds GPU texture limits.
     */
    fun importLayerImage(uri: Uri, layerName: String): DepthLayer? {
        val resolver = context.contentResolver
        val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { stream ->
            BitmapFactory.decodeStream(stream, null, boundsOpts)
        }
        val origW = boundsOpts.outWidth
        val origH = boundsOpts.outHeight
        if (origW <= 0 || origH <= 0) return null

        var sampleSize = 1
        while ((origW / sampleSize) > MAX_IMAGE_DIM * 2 || (origH / sampleSize) > MAX_IMAGE_DIM * 2) {
            sampleSize *= 2
        }

        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
        val decoded = resolver.openInputStream(uri)?.use { stream ->
            BitmapFactory.decodeStream(stream, null, decodeOpts)
        } ?: return null

        val maxSide = max(decoded.width, decoded.height)
        val finalBitmap = if (maxSide > MAX_IMAGE_DIM) {
            val scale = MAX_IMAGE_DIM.toFloat() / maxSide.toFloat()
            val targetW = (decoded.width * scale).roundToInt().coerceAtLeast(1)
            val targetH = (decoded.height * scale).roundToInt().coerceAtLeast(1)
            Bitmap.createScaledBitmap(decoded, targetW, targetH, true).also {
                if (it !== decoded) decoded.recycle()
            }
        } else {
            decoded
        }

        val id = UUID.randomUUID().toString()
        val fileName = "$id.png"
        val outFile = File(imagesDir, fileName)
        FileOutputStream(outFile).use { fos ->
            // PNG preserves transparency if the user prepared a transparent depth map.
            finalBitmap.compress(Bitmap.CompressFormat.PNG, 100, fos)
        }
        val w = finalBitmap.width
        val h = finalBitmap.height
        finalBitmap.recycle()

        return DepthLayer(
            id = id,
            name = layerName.ifBlank { "Карта глубин" },
            imageFileName = fileName,
            imageWidth = w,
            imageHeight = h
        )
    }

    fun deleteLayerImage(layer: DepthLayer) {
        val f = getLayerImageFile(layer)
        if (f.exists()) f.delete()
    }

    fun loadWaypoints(): MutableList<Waypoint> {
        if (!waypointsFile.exists()) return mutableListOf()
        return try {
            val arr = JSONArray(waypointsFile.readText())
            val list = mutableListOf<Waypoint>()
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val catName = obj.optString("category", WaypointCategory.SPOT.name)
                val cat = WaypointCategory.entries.firstOrNull { it.name == catName }
                    ?: WaypointCategory.SPOT
                val depth = if (obj.has("depthMeters") && !obj.isNull("depthMeters")) {
                    obj.getDouble("depthMeters")
                } else null
                list.add(
                    Waypoint(
                        id = obj.getString("id"),
                        name = obj.getString("name"),
                        category = cat,
                        depthMeters = depth,
                        note = obj.optString("note", ""),
                        latitude = obj.getDouble("latitude"),
                        longitude = obj.getDouble("longitude"),
                        createdAt = obj.optLong("createdAt", System.currentTimeMillis())
                    )
                )
            }
            list
        } catch (_: Exception) {
            mutableListOf()
        }
    }

    fun saveWaypoints(waypoints: List<Waypoint>) {
        val arr = JSONArray()
        waypoints.forEach { wp ->
            arr.put(
                JSONObject().apply {
                    put("id", wp.id)
                    put("name", wp.name)
                    put("category", wp.category.name)
                    if (wp.depthMeters != null) put("depthMeters", wp.depthMeters)
                    else put("depthMeters", JSONObject.NULL)
                    put("note", wp.note)
                    put("latitude", wp.latitude)
                    put("longitude", wp.longitude)
                    put("createdAt", wp.createdAt)
                }
            )
        }
        waypointsFile.writeText(arr.toString(2))
    }
}
