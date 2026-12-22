package by.mapfish.depth

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Point
import android.graphics.PointF
import android.location.LocationManager
import android.os.Bundle
import android.widget.LinearLayout
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import by.mapfish.depth.data.AppRepository
import by.mapfish.depth.databinding.ActivityCalibrationBinding
import by.mapfish.depth.map.GeoMath
import by.mapfish.depth.map.MapSources
import by.mapfish.depth.model.BaseMapType
import by.mapfish.depth.model.ControlPoint
import by.mapfish.depth.model.DepthLayer
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.Overlay
import java.util.UUID

class CalibrationActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_LAYER_ID = "extra_layer_id"
        const val EXTRA_INIT_LAT = "extra_init_lat"
        const val EXTRA_INIT_LON = "extra_init_lon"
    }

    private lateinit var binding: ActivityCalibrationBinding
    private lateinit var repo: AppRepository
    private lateinit var layer: DepthLayer
    private var layerBitmap: Bitmap? = null

    private val workingPoints = mutableListOf<ControlPoint>()
    private var baseMapType = BaseMapType.SATELLITE
    private var splitMode = 0 // 0 = 50/50, 1 = focus map, 2 = focus image

    private lateinit var previewOverlay: CalibrationPreviewOverlay

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityCalibrationBinding.inflate(layoutInflater)
        setContentView(binding.root)

        repo = AppRepository(this)
        val layerId = intent.getStringExtra(EXTRA_LAYER_ID)
        val found = repo.loadLayers().firstOrNull { it.id == layerId }
        if (found == null) {
            Toast.makeText(this, "Слой не найден", Toast.LENGTH_SHORT).show()
            finish()
            return
        }
        layer = found
        workingPoints.addAll(layer.controlPoints)
        layerBitmap = repo.loadLayerBitmap(layer, applyColorMode = false)

        binding.tvCalibTitle.text = layer.name
        baseMapType = repo.getBaseMapType()

        setupMap()
        setupImage()
        setupActions()
        refreshPointsUi()
    }

    private fun setupMap() {
        val map = binding.calibMapView
        map.setMultiTouchControls(true)
        map.isTilesScaledToDpi = true
        map.setTileSource(MapSources.getTileSource(baseMapType))
        binding.btnCalibMapType.text = baseMapType.label

        previewOverlay = CalibrationPreviewOverlay()
        map.overlays.add(previewOverlay)

        val initLat = intent.getDoubleExtra(EXTRA_INIT_LAT, Double.NaN)
        val initLon = intent.getDoubleExtra(EXTRA_INIT_LON, Double.NaN)

        when {
            workingPoints.isNotEmpty() -> {
                map.controller.setZoom(13.5)
                map.controller.setCenter(
                    GeoPoint(workingPoints[0].latitude, workingPoints[0].longitude)
                )
            }
            !initLat.isNaN() && !initLon.isNaN() -> {
                map.controller.setZoom(13.0)
                map.controller.setCenter(GeoPoint(initLat, initLon))
            }
            else -> {
                map.controller.setZoom(7.5)
                map.controller.setCenter(GeoPoint(53.9023, 27.5619))
            }
        }
    }

    private fun setupImage() {
        binding.calibImageView.setImageBitmap(layerBitmap)
    }

    private fun setupActions() {
        binding.btnCancelCalib.setOnClickListener { finish() }

        binding.btnCalibMapType.setOnClickListener {
            val types = BaseMapType.entries
            baseMapType = types[(baseMapType.ordinal + 1) % types.size]
            binding.calibMapView.setTileSource(MapSources.getTileSource(baseMapType))
            binding.btnCalibMapType.text = baseMapType.label
        }

        binding.btnCalibMyGps.setOnClickListener { jumpTopMapToLastGps() }

        binding.btnAddCalibPoint.setOnClickListener {
            if (workingPoints.size >= 4) {
                Toast.makeText(
                    this,
                    "Максимум 4 точки уже добавлены. Удалите последнюю, если нужно поправить.",
                    Toast.LENGTH_SHORT
                ).show()
                return@setOnClickListener
            }
            val normPt = binding.calibImageView.getCenterNormalizedPoint()
            if (normPt == null) {
                Toast.makeText(this, "Картинка ещё загружается", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            val mapCenter = binding.calibMapView.mapCenter
            workingPoints.add(
                ControlPoint(
                    id = UUID.randomUUID().toString(),
                    imageNormX = normPt.x.toDouble(),
                    imageNormY = normPt.y.toDouble(),
                    latitude = mapCenter.latitude,
                    longitude = mapCenter.longitude
                )
            )
            refreshPointsUi()
        }

        binding.btnUndoPoint.setOnClickListener {
            if (workingPoints.isNotEmpty()) {
                workingPoints.removeAt(workingPoints.lastIndex)
                refreshPointsUi()
            }
        }

        binding.btnSplitMode.setOnClickListener {
            splitMode = (splitMode + 1) % 3
            val topParams = binding.topMapContainer.layoutParams as LinearLayout.LayoutParams
            val botParams = binding.bottomImageContainer.layoutParams as LinearLayout.LayoutParams
            when (splitMode) {
                0 -> {
                    topParams.weight = 1f
                    botParams.weight = 1f
                    binding.btnSplitMode.text = "50/50"
                }
                1 -> {
                    topParams.weight = 2.6f
                    botParams.weight = 1f
                    binding.btnSplitMode.text = "Карта"
                }
                else -> {
                    topParams.weight = 1f
                    botParams.weight = 2.6f
                    binding.btnSplitMode.text = "Схема"
                }
            }
            binding.topMapContainer.layoutParams = topParams
            binding.bottomImageContainer.layoutParams = botParams
        }

        binding.btnSaveCalib.setOnClickListener {
            val warning = GeoMath.validateCalibrationGeometry(workingPoints)
            if (workingPoints.size < 2) {
                AlertDialog.Builder(this)
                    .setTitle("Недостаточно точек")
                    .setMessage(warning)
                    .setPositiveButton("Понятно", null)
                    .show()
                return@setOnClickListener
            }
            if (warning != null) {
                AlertDialog.Builder(this)
                    .setTitle("Проверьте расположение точек")
                    .setMessage("$warning\n\nВсё равно сохранить привязку?")
                    .setPositiveButton("Сохранить") { _, _ -> commitSave() }
                    .setNegativeButton("Исправить", null)
                    .show()
            } else {
                commitSave()
            }
        }
    }

    private fun commitSave() {
        val allLayers = repo.loadLayers()
        val target = allLayers.firstOrNull { it.id == layer.id }
        if (target != null) {
            target.controlPoints.clear()
            target.controlPoints.addAll(workingPoints)
            target.visible = true
            repo.saveLayers(allLayers)
        }
        setResult(RESULT_OK)
        finish()
    }

    @SuppressLint("MissingPermission")
    private fun jumpTopMapToLastGps() {
        try {
            val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
            val loc = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)
                ?: lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)
            if (loc != null) {
                binding.calibMapView.controller.animateTo(
                    GeoPoint(loc.latitude, loc.longitude),
                    14.5,
                    500L
                )
            } else {
                Toast.makeText(this, "GPS-позиция пока не определена", Toast.LENGTH_SHORT).show()
            }
        } catch (_: SecurityException) {
            Toast.makeText(this, "Нет разрешения на GPS", Toast.LENGTH_SHORT).show()
        }
    }

    private fun refreshPointsUi() {
        val count = workingPoints.size
        val hint = when (count) {
            0, 1 -> "мин. 2, лучше 3–4"
            2 -> "готово! Можно добавить 3–4 для точности"
            3 -> "хорошая точность (можно 4-ю)"
            else -> "максимальная точность"
        }
        binding.tvCalibPointsInfo.text = "Точек: $count/4 ($hint)"
        binding.btnUndoPoint.isEnabled = count > 0

        binding.calibImageView.setControlMarkers(
            workingPoints.map { PointF(it.imageNormX.toFloat(), it.imageNormY.toFloat()) }
        )
        binding.calibMapView.invalidate()
    }

    override fun onResume() {
        super.onResume()
        binding.calibMapView.onResume()
    }

    override fun onPause() {
        super.onPause()
        binding.calibMapView.onPause()
    }

    override fun onDestroy() {
        super.onDestroy()
        layerBitmap?.let { if (!it.isRecycled) it.recycle() }
        layerBitmap = null
    }

    private inner class CalibrationPreviewOverlay : Overlay() {
        private val previewPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
            alpha = 120
        }
        private val previewMatrix = Matrix()
        private val pt = Point()

        private val pinFill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#F59E0B")
            style = Paint.Style.FILL
        }
        private val pinStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            strokeWidth = 3f
            style = Paint.Style.STROKE
        }
        private val pinText = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.BLACK
            textSize = 28f
            textAlign = Paint.Align.CENTER
            isFakeBoldText = true
        }

        override fun draw(canvas: Canvas, mapView: MapView, shadow: Boolean) {
            if (shadow) return
            val projection = mapView.projection
            val bmp = layerBitmap

            // Live overlay preview as soon as >= 2 points are placed.
            if (bmp != null && !bmp.isRecycled && workingPoints.size >= 2) {
                val n = workingPoints.size.coerceAtMost(4)
                val src = FloatArray(n * 2)
                val dst = FloatArray(n * 2)
                for (i in 0 until n) {
                    val cp = workingPoints[i]
                    src[i * 2] = (cp.imageNormX * bmp.width).toFloat()
                    src[i * 2 + 1] = (cp.imageNormY * bmp.height).toFloat()
                    projection.toPixels(GeoPoint(cp.latitude, cp.longitude), pt)
                    dst[i * 2] = pt.x.toFloat()
                    dst[i * 2 + 1] = pt.y.toFloat()
                }
                previewMatrix.reset()
                if (previewMatrix.setPolyToPoly(src, 0, dst, 0, n)) {
                    canvas.drawBitmap(bmp, previewMatrix, previewPaint)
                }
            }

            // Numbered calibration pins on map.
            workingPoints.forEachIndexed { index, cp ->
                projection.toPixels(GeoPoint(cp.latitude, cp.longitude), pt)
                val x = pt.x.toFloat()
                val y = pt.y.toFloat()
                canvas.drawCircle(x, y, 18f, pinFill)
                canvas.drawCircle(x, y, 18f, pinStroke)
                canvas.drawText("${index + 1}", x, y + 10f, pinText)
            }
        }
    }
}
