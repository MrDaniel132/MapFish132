package by.mapfish.depth

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.Spinner
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.widget.doAfterTextChanged
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import by.mapfish.depth.data.AppRepository
import by.mapfish.depth.databinding.ActivityMainBinding
import by.mapfish.depth.databinding.DialogListSheetBinding
import by.mapfish.depth.databinding.DialogSearchSheetBinding
import by.mapfish.depth.databinding.DialogSettingsSheetBinding
import by.mapfish.depth.databinding.ItemDepthLayerBinding
import by.mapfish.depth.databinding.ItemSearchResultBinding
import by.mapfish.depth.databinding.ItemWaypointBinding
import by.mapfish.depth.gps.GnssSnapshot
import by.mapfish.depth.gps.PrecisionLocationEngine
import by.mapfish.depth.map.DepthImageOverlay
import by.mapfish.depth.map.GeoMath
import by.mapfish.depth.map.MapSearchHelper
import by.mapfish.depth.map.MapSources
import by.mapfish.depth.map.SearchResult
import by.mapfish.depth.map.UserGpsOverlay
import by.mapfish.depth.map.WaypointOverlay
import by.mapfish.depth.model.BaseMapType
import by.mapfish.depth.model.DepthColorMode
import by.mapfish.depth.model.DepthLayer
import by.mapfish.depth.model.Waypoint
import by.mapfish.depth.model.WaypointCategory
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.textfield.TextInputEditText
import org.osmdroid.tileprovider.cachemanager.CacheManager
import org.osmdroid.tileprovider.tilesource.TileSourcePolicyException
import org.osmdroid.util.GeoPoint
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var repo: AppRepository
    private lateinit var locationEngine: PrecisionLocationEngine

    private val depthOverlay = DepthImageOverlay()
    private val userGpsOverlay = UserGpsOverlay()
    private lateinit var waypointOverlay: WaypointOverlay

    private var layers = mutableListOf<DepthLayer>()
    private var waypoints = mutableListOf<Waypoint>()
    private var baseMapType = BaseMapType.SATELLITE

    private var currentGps: GnssSnapshot? = null
    private var followGps = false
    private var hasCenteredInitially = false
    private var activeSliderLayerId: String? = null

    private val ioExecutor = Executors.newSingleThreadExecutor()

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val granted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        if (granted) {
            startGps()
        } else {
            binding.tvGpsStatus.text = getString(R.string.gps_no_permission)
        }
    }

    private val pickImageLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            promptLayerNameAndImport(uri)
        }
    }

    private val calibrationLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        reloadLayersAndRefreshMap(centerOnLatest = true)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        repo = AppRepository(this)
        baseMapType = repo.getBaseMapType()

        locationEngine = PrecisionLocationEngine(
            context = this,
            onLocationUpdate = { snapshot -> onGnssUpdate(snapshot) },
            onCompassUpdate = { deg ->
                userGpsOverlay.compassHeadingDeg = deg
                binding.mapView.invalidate()
            }
        ).apply {
            smoothingEnabled = repo.isGpsSmoothingEnabled()
            gpsIntervalMs = repo.getGpsIntervalMs()
        }

        setupMap()
        applySettingsToMapAndWindow()
        setupUiControls()
        reloadLayersAndRefreshMap(centerOnLatest = true)
        reloadWaypoints()
        checkLocationPermission()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupMap() {
        val map = binding.mapView
        map.setMultiTouchControls(true)
        map.isTilesScaledToDpi = true
        map.setTileSource(MapSources.getTileSource(baseMapType))
        binding.btnBaseMap.text = baseMapType.label

        // Center on Belarus by default.
        map.controller.setZoom(7.5)
        map.controller.setCenter(GeoPoint(53.9023, 27.5619))

        waypointOverlay = WaypointOverlay(
            onWaypointTap = { wp -> showWaypointActionDialog(wp) },
            onMapLongPress = { geo ->
                showAddWaypointDialog(geo.latitude, geo.longitude)
            }
        )

        map.overlays.add(depthOverlay)
        map.overlays.add(waypointOverlay)
        map.overlays.add(userGpsOverlay)

        // Disable GPS auto-follow if the user manually pans the map.
        map.setOnTouchListener { _, event ->
            if (event.actionMasked == MotionEvent.ACTION_MOVE && followGps) {
                setFollowMode(false)
            }
            false
        }
    }

    private fun setupUiControls() {
        updateFilterBadgeUi()

        binding.tvGpsFilterBadge.setOnClickListener {
            val next = !locationEngine.smoothingEnabled
            locationEngine.smoothingEnabled = next
            repo.setGpsSmoothingEnabled(next)
            updateFilterBadgeUi()
        }

        binding.tvCoords.setOnClickListener {
            val gps = currentGps ?: return@setOnClickListener
            val text = String.format(Locale.US, "%.6f, %.6f", gps.latitude, gps.longitude)
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("GPS", text))
            Toast.makeText(this, "Координаты скопированы: $text", Toast.LENGTH_SHORT).show()
        }

        binding.btnBaseMap.setOnClickListener {
            val types = BaseMapType.entries
            baseMapType = types[(baseMapType.ordinal + 1) % types.size]
            repo.setBaseMapType(baseMapType)
            binding.mapView.setTileSource(MapSources.getTileSource(baseMapType))
            binding.btnBaseMap.text = baseMapType.label
        }

        binding.btnSearchMap.setOnClickListener { showSearchSheet() }
        binding.btnSettings.setOnClickListener { showSettingsSheet() }

        binding.btnDepthLayers.setOnClickListener { showLayersSheet() }
        binding.btnWaypoints.setOnClickListener { showWaypointsSheet() }

        binding.btnCenterGps.setOnClickListener {
            val gps = currentGps
            if (gps == null) {
                checkLocationPermission()
                Toast.makeText(this, "Ожидание GPS-сигнала…", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            setFollowMode(true)
            val targetZoom = maxOf(binding.mapView.zoomLevelDouble, 15.5)
            binding.mapView.controller.animateTo(
                GeoPoint(gps.latitude, gps.longitude),
                targetZoom,
                450L
            )
        }

        binding.btnAddWaypointHere.setOnClickListener {
            val gps = currentGps
            if (gps != null) {
                showAddWaypointDialog(gps.latitude, gps.longitude)
            } else {
                val center = binding.mapView.mapCenter
                showAddWaypointDialog(center.latitude, center.longitude)
            }
        }

        binding.btnStopNav.setOnClickListener {
            userGpsOverlay.targetWaypoint = null
            waypointOverlay.selectedWaypointId = null
            binding.navBanner.visibility = View.GONE
            binding.mapView.invalidate()
        }

        binding.sliderOpacity.addOnChangeListener { _, value, fromUser ->
            if (!fromUser) return@addOnChangeListener
            val layer = layers.firstOrNull { it.id == activeSliderLayerId } ?: return@addOnChangeListener
            layer.opacity = value
            binding.tvOpacityPct.text = "${(value * 100).toInt()}%"
            depthOverlay.updateLayerVisuals(layer.id, value, layer.visible)
            binding.mapView.invalidate()
        }

        binding.sliderOpacity.addOnSliderTouchListener(object :
            com.google.android.material.slider.Slider.OnSliderTouchListener {
            override fun onStartTrackingTouch(slider: com.google.android.material.slider.Slider) = Unit
            override fun onStopTrackingTouch(slider: com.google.android.material.slider.Slider) {
                repo.saveLayers(layers)
            }
        })

        binding.toggleColorMode.addOnButtonCheckedListener { _, checkedId, isChecked ->
            if (!isChecked) return@addOnButtonCheckedListener
            val layer = layers.firstOrNull { it.id == activeSliderLayerId } ?: return@addOnButtonCheckedListener
            val nextMode = when (checkedId) {
                binding.btnModeThermal.id -> DepthColorMode.THERMAL
                binding.btnModeSonar.id -> DepthColorMode.SONAR
                binding.btnModeShallow.id -> DepthColorMode.SHALLOW_ALERT
                else -> DepthColorMode.ORIGINAL
            }
            if (layer.colorMode == nextMode) return@addOnButtonCheckedListener
            layer.colorMode = nextMode
            repo.saveLayers(layers)
            Toast.makeText(this, "Режим: ${nextMode.fullLabel}", Toast.LENGTH_SHORT).show()
            reloadLayersAndRefreshMap(centerOnLatest = false)
        }
    }

    private fun updateFilterBadgeUi() {
        val enabled = locationEngine.smoothingEnabled
        binding.tvGpsFilterBadge.text = if (enabled) "ФИЛЬТР: ВКЛ" else "СЫРОЙ GPS"
    }

    private fun setFollowMode(enabled: Boolean) {
        followGps = enabled
        val colorRes = if (enabled) R.color.accent else R.color.primary
        binding.btnCenterGps.backgroundTintList =
            ColorStateList.valueOf(ContextCompat.getColor(this, colorRes))
    }

    private fun checkLocationPermission() {
        val fine = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        if (fine) {
            startGps()
        } else {
            permissionLauncher.launch(
                arrayOf(
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                )
            )
        }
    }

    private fun startGps() {
        if (!locationEngine.isGpsEnabled()) {
            binding.tvGpsStatus.text = "Включите GPS в настройках телефона"
        }
        locationEngine.start()
    }

    private fun onGnssUpdate(snapshot: GnssSnapshot) {
        currentGps = snapshot
        userGpsOverlay.snapshot = snapshot

        val accColor = when {
            snapshot.accuracyMeters <= 5f -> R.color.gps_good
            snapshot.accuracyMeters <= 15f -> R.color.gps_medium
            else -> R.color.gps_poor
        }
        binding.gpsStatusDot.setBackgroundColor(ContextCompat.getColor(this, accColor))

        val satPart = if (snapshot.satellitesVisible > 0) {
            " • ${snapshot.satellitesUsed}/${snapshot.satellitesVisible} сп."
        } else ""
        val sysPart = if (snapshot.constellations.isNotBlank()) " (${snapshot.constellations})" else ""
        val mockPart = if (snapshot.isMock) " [RTK/Mock]" else ""

        binding.tvGpsStatus.text = String.format(
            Locale.US,
            "Точность ±%.1f м%s%s%s",
            snapshot.accuracyMeters,
            satPart,
            sysPart,
            mockPart
        )

        val kmh = snapshot.speedMps * 3.6f
        binding.tvCoords.text = String.format(
            Locale.US,
            "%s  •  %.1f км/ч",
            GeoMath.formatCoords(snapshot.latitude, snapshot.longitude),
            kmh
        )

        userGpsOverlay.targetWaypoint?.let { updateNavBanner(it, snapshot) }

        if (!hasCenteredInitially && layers.none { it.visible && it.isCalibrated }) {
            hasCenteredInitially = true
            binding.mapView.controller.animateTo(
                GeoPoint(snapshot.latitude, snapshot.longitude),
                14.5,
                500L
            )
        } else if (followGps) {
            binding.mapView.controller.setCenter(GeoPoint(snapshot.latitude, snapshot.longitude))
        }

        binding.mapView.invalidate()
    }

    private fun updateNavBanner(wp: Waypoint, gps: GnssSnapshot) {
        val dist = GeoMath.distanceMeters(gps.latitude, gps.longitude, wp.latitude, wp.longitude)
        val bearing = GeoMath.bearingDegrees(gps.latitude, gps.longitude, wp.latitude, wp.longitude)
        binding.navBanner.visibility = View.VISIBLE
        binding.tvNavTarget.text = String.format(
            Locale.US,
            "→ %s: %s (азимут %.0f°)",
            wp.name,
            GeoMath.formatDistance(dist),
            bearing
        )
    }

    private fun reloadLayersAndRefreshMap(centerOnLatest: Boolean) {
        layers = repo.loadLayers()
        ioExecutor.execute {
            val loadedPairs = mutableListOf<Pair<DepthLayer, Bitmap?>>()
            for (layer in layers) {
                val bmp = if (layer.visible && layer.isCalibrated) {
                    repo.loadLayerBitmap(layer)
                } else null
                loadedPairs.add(layer to bmp)
            }
            runOnUiThread {
                depthOverlay.setLayers(loadedPairs)
                refreshOpacityCard()
                if (centerOnLatest) {
                    val calibrated = layers.lastOrNull { it.visible && it.isCalibrated }
                    if (calibrated != null && calibrated.controlPoints.isNotEmpty()) {
                        val lats = calibrated.controlPoints.map { it.latitude }
                        val lons = calibrated.controlPoints.map { it.longitude }
                        val midLat = (lats.min() + lats.max()) / 2.0
                        val midLon = (lons.min() + lons.max()) / 2.0
                        binding.mapView.controller.animateTo(
                            GeoPoint(midLat, midLon),
                            11.5,
                            500L
                        )
                    }
                }
                binding.mapView.invalidate()
            }
        }
    }

    private fun refreshOpacityCard() {
        val active = layers.lastOrNull { it.visible && it.isCalibrated }
        if (active == null) {
            activeSliderLayerId = null
            binding.opacityCard.visibility = View.GONE
        } else {
            activeSliderLayerId = active.id
            binding.opacityCard.visibility = View.VISIBLE
            binding.tvActiveLayerName.text = "Слой: ${active.name}"
            binding.sliderOpacity.value = active.opacity.coerceIn(0f, 1f)
            binding.tvOpacityPct.text = "${(active.opacity * 100).toInt()}%"
            val btnId = when (active.colorMode) {
                DepthColorMode.THERMAL -> binding.btnModeThermal.id
                DepthColorMode.SONAR -> binding.btnModeSonar.id
                DepthColorMode.SHALLOW_ALERT -> binding.btnModeShallow.id
                DepthColorMode.ORIGINAL -> binding.btnModeOriginal.id
            }
            if (binding.toggleColorMode.checkedButtonId != btnId) {
                binding.toggleColorMode.check(btnId)
            }
        }
    }

    private fun reloadWaypoints() {
        waypoints = repo.loadWaypoints()
        waypointOverlay.waypoints = waypoints
        binding.btnWaypoints.text = "Точки (${waypoints.size})"
        binding.mapView.invalidate()
    }

    private fun promptLayerNameAndImport(uri: Uri) {
        val input = EditText(this).apply {
            hint = "Например: Минское море"
            setPadding(48, 32, 48, 16)
        }
        AlertDialog.Builder(this)
            .setTitle("Название водоёма")
            .setView(input)
            .setPositiveButton("Загрузить") { _, _ ->
                val name = input.text.toString().trim().ifBlank { "Карта глубин ${layers.size + 1}" }
                Toast.makeText(this, "Обработка изображения…", Toast.LENGTH_SHORT).show()
                ioExecutor.execute {
                    val imported = repo.importLayerImage(uri, name)
                    runOnUiThread {
                        if (imported == null) {
                            Toast.makeText(this, "Не удалось прочитать картинку", Toast.LENGTH_LONG).show()
                        } else {
                            layers.add(imported)
                            repo.saveLayers(layers)
                            openCalibration(imported)
                        }
                    }
                }
            }
            .setNegativeButton("Отмена", null)
            .show()
    }

    private fun openCalibration(layer: DepthLayer) {
        val intent = Intent(this, CalibrationActivity::class.java).apply {
            putExtra(CalibrationActivity.EXTRA_LAYER_ID, layer.id)
            val center = binding.mapView.mapCenter
            putExtra(CalibrationActivity.EXTRA_INIT_LAT, center.latitude)
            putExtra(CalibrationActivity.EXTRA_INIT_LON, center.longitude)
        }
        calibrationLauncher.launch(intent)
    }

    private fun showLayersSheet() {
        val dialog = BottomSheetDialog(this)
        val sheetBinding = DialogListSheetBinding.inflate(layoutInflater)
        dialog.setContentView(sheetBinding.root)

        sheetBinding.tvSheetTitle.text = "Карты глубин"
        sheetBinding.btnSheetPrimaryAction.text = "+ Загрузить"
        sheetBinding.btnSheetPrimaryAction.setOnClickListener {
            dialog.dismiss()
            pickImageLauncher.launch(arrayOf("image/*"))
        }

        fun refreshSheet() {
            sheetBinding.tvSheetEmpty.visibility = if (layers.isEmpty()) View.VISIBLE else View.GONE
            sheetBinding.rvSheetItems.layoutManager = LinearLayoutManager(this)
            sheetBinding.rvSheetItems.adapter = DepthLayerAdapter(
                items = layers,
                onToggle = { layer, checked ->
                    layer.visible = checked
                    repo.saveLayers(layers)
                    reloadLayersAndRefreshMap(centerOnLatest = false)
                },
                onFocus = { layer ->
                    layer.controlPoints.firstOrNull()?.let { cp ->
                        setFollowMode(false)
                        binding.mapView.controller.animateTo(
                            GeoPoint(cp.latitude, cp.longitude),
                            13.5,
                            450L
                        )
                        dialog.dismiss()
                    } ?: run {
                        Toast.makeText(this, "Сначала привяжите карту по точкам", Toast.LENGTH_SHORT).show()
                    }
                },
                onEditCalib = { layer ->
                    dialog.dismiss()
                    openCalibration(layer)
                },
                onDelete = { layer ->
                    AlertDialog.Builder(this)
                        .setTitle("Удалить карту?")
                        .setMessage("Удалить «${layer.name}»?")
                        .setPositiveButton("Удалить") { _, _ ->
                            layers.removeAll { it.id == layer.id }
                            repo.saveLayers(layers)
                            repo.deleteLayerImage(layer)
                            reloadLayersAndRefreshMap(centerOnLatest = false)
                            refreshSheet()
                        }
                        .setNegativeButton("Отмена", null)
                        .show()
                }
            )
        }

        refreshSheet()
        dialog.show()
    }

    private fun showWaypointsSheet() {
        val dialog = BottomSheetDialog(this)
        val sheetBinding = DialogListSheetBinding.inflate(layoutInflater)
        dialog.setContentView(sheetBinding.root)

        sheetBinding.tvSheetTitle.text = "Рыболовные точки"
        sheetBinding.btnSheetPrimaryAction.text = "+ Здесь"
        sheetBinding.btnSheetPrimaryAction.setOnClickListener {
            dialog.dismiss()
            val gps = currentGps
            if (gps != null) {
                showAddWaypointDialog(gps.latitude, gps.longitude)
            } else {
                val c = binding.mapView.mapCenter
                showAddWaypointDialog(c.latitude, c.longitude)
            }
        }
        sheetBinding.tvSheetEmpty.text = "Точек пока нет. Нажмите и удерживайте место на карте или кнопку «+ Точка здесь»."

        fun refreshSheet() {
            sheetBinding.tvSheetEmpty.visibility = if (waypoints.isEmpty()) View.VISIBLE else View.GONE
            sheetBinding.rvSheetItems.layoutManager = LinearLayoutManager(this)
            sheetBinding.rvSheetItems.adapter = WaypointAdapter(
                items = waypoints,
                currentGps = currentGps,
                onFocus = { wp ->
                    setFollowMode(false)
                    binding.mapView.controller.animateTo(
                        GeoPoint(wp.latitude, wp.longitude),
                        16.0,
                        450L
                    )
                    dialog.dismiss()
                },
                onNavigate = { wp ->
                    startNavigatingTo(wp)
                    dialog.dismiss()
                },
                onDelete = { wp ->
                    waypoints.removeAll { it.id == wp.id }
                    if (userGpsOverlay.targetWaypoint?.id == wp.id) {
                        userGpsOverlay.targetWaypoint = null
                        waypointOverlay.selectedWaypointId = null
                        binding.navBanner.visibility = View.GONE
                    }
                    repo.saveWaypoints(waypoints)
                    reloadWaypoints()
                    refreshSheet()
                }
            )
        }

        refreshSheet()
        dialog.show()
    }

    private fun showAddWaypointDialog(lat: Double, lon: Double) {
        val view = LayoutInflater.from(this).inflate(R.layout.dialog_add_waypoint, null)
        val etName = view.findViewById<TextInputEditText>(R.id.etWpName)
        val spinner = view.findViewById<Spinner>(R.id.spinnerWpCategory)
        val etDepth = view.findViewById<TextInputEditText>(R.id.etWpDepth)
        val etNote = view.findViewById<TextInputEditText>(R.id.etWpNote)

        val categories = WaypointCategory.entries
        spinner.adapter = ArrayAdapter(
            this,
            android.R.layout.simple_spinner_dropdown_item,
            categories.map { it.label }
        )

        AlertDialog.Builder(this)
            .setTitle("Новая точка")
            .setMessage(GeoMath.formatCoords(lat, lon))
            .setView(view)
            .setPositiveButton("Сохранить") { _, _ ->
                val cat = categories[spinner.selectedItemPosition]
                val name = etName.text?.toString()?.trim()?.ifBlank { cat.label } ?: cat.label
                val depth = etDepth.text?.toString()?.replace(',', '.')?.toDoubleOrNull()
                val note = etNote.text?.toString()?.trim().orEmpty()

                waypoints.add(
                    Waypoint(
                        id = UUID.randomUUID().toString(),
                        name = name,
                        category = cat,
                        depthMeters = depth,
                        note = note,
                        latitude = lat,
                        longitude = lon
                    )
                )
                repo.saveWaypoints(waypoints)
                reloadWaypoints()
            }
            .setNegativeButton("Отмена", null)
            .show()
    }

    private fun showWaypointActionDialog(wp: Waypoint) {
        val gps = currentGps
        val distLine = if (gps != null) {
            val d = GeoMath.distanceMeters(gps.latitude, gps.longitude, wp.latitude, wp.longitude)
            val b = GeoMath.bearingDegrees(gps.latitude, gps.longitude, wp.latitude, wp.longitude)
            "\nРасстояние: ${GeoMath.formatDistance(d)} (азимут ${b.toInt()}°)"
        } else ""
        val depthLine = wp.depthMeters?.let { String.format(Locale.US, "\nГлубина: %.1f м", it) } ?: ""
        val noteLine = if (wp.note.isNotBlank()) "\nЗаметка: ${wp.note}" else ""

        AlertDialog.Builder(this)
            .setTitle("${wp.category.label}: ${wp.name}")
            .setMessage("${GeoMath.formatCoords(wp.latitude, wp.longitude)}$depthLine$distLine$noteLine")
            .setPositiveButton("Вести к точке") { _, _ -> startNavigatingTo(wp) }
            .setNeutralButton("Удалить") { _, _ ->
                waypoints.removeAll { it.id == wp.id }
                if (userGpsOverlay.targetWaypoint?.id == wp.id) {
                    userGpsOverlay.targetWaypoint = null
                    waypointOverlay.selectedWaypointId = null
                    binding.navBanner.visibility = View.GONE
                }
                repo.saveWaypoints(waypoints)
                reloadWaypoints()
            }
            .setNegativeButton("Закрыть", null)
            .show()
    }

    private fun applySettingsToMapAndWindow() {
        userGpsOverlay.showAccuracyCircle = repo.isShowAccuracyCircle()
        waypointOverlay.showLabels = repo.isShowWaypointLabels()
        if (repo.isKeepScreenOn()) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        binding.mapView.invalidate()
    }

    private fun showSearchSheet() {
        val dialog = BottomSheetDialog(this)
        val sb = DialogSearchSheetBinding.inflate(layoutInflater)
        dialog.setContentView(sb.root)

        val searchResults = mutableListOf<SearchResult>()
        val adapter = SearchResultAdapter(searchResults) { item ->
            setFollowMode(false)
            binding.mapView.controller.animateTo(
                GeoPoint(item.latitude, item.longitude),
                item.zoom,
                500L
            )
            dialog.dismiss()
        }
        sb.rvSearchResults.layoutManager = LinearLayoutManager(this)
        sb.rvSearchResults.adapter = adapter

        fun updateList(items: List<SearchResult>, statusText: String) {
            searchResults.clear()
            searchResults.addAll(items)
            adapter.notifyDataSetChanged()
            sb.tvSearchStatus.text = statusText
        }

        // Seed with calibrated layers if query is empty.
        val initialLayers = layers.filter { it.isCalibrated }.map { layer ->
            val cp = layer.controlPoints.first()
            SearchResult(
                title = layer.name,
                subtitle = "Ваша карта глубин (${layer.controlPoints.size} т.)",
                latitude = cp.latitude,
                longitude = cp.longitude,
                zoom = 13.5,
                badge = "ГЛУБИНЫ"
            )
        }
        if (initialLayers.isNotEmpty()) {
            updateList(initialLayers, "Ваши карты глубин (или введите запрос для поиска):")
        }

        sb.etSearchQuery.doAfterTextChanged { editable ->
            val q = editable?.toString().orEmpty()
            val local = MapSearchHelper.searchLocal(q, layers, waypoints)
            if (local.isNotEmpty()) {
                updateList(local, "Локальные совпадения (нажмите «Найти» для поиска по всей карте):")
            } else if (q.isBlank()) {
                updateList(initialLayers, "Введите название водоёма, населённого пункта или координаты.")
            }
        }

        fun runFullSearch() {
            val q = sb.etSearchQuery.text?.toString().orEmpty().trim()
            if (q.isEmpty()) return
            val local = MapSearchHelper.searchLocal(q, layers, waypoints)
            sb.progressSearch.visibility = View.VISIBLE
            sb.tvSearchStatus.text = "Поиск…"

            ioExecutor.execute {
                val online = try {
                    MapSearchHelper.searchOnline(q) to null
                } catch (e: Exception) {
                    emptyList<SearchResult>() to (e.message ?: "ошибка сети")
                }
                runOnUiThread {
                    sb.progressSearch.visibility = View.GONE
                    val combined = local + online.first
                    val status = when {
                        online.second != null && combined.isNotEmpty() ->
                            "Нет доступа к онлайн-поиску — показаны локальные результаты (${combined.size})"
                        online.second != null ->
                            "Нет подключения к интернету для онлайн-поиска. Координаты и свои точки работают офлайн."
                        combined.isEmpty() ->
                            "Ничего не найдено по запросу «$q»"
                        else ->
                            "Найдено результатов: ${combined.size}"
                    }
                    updateList(combined, status)
                }
            }
        }

        sb.btnRunSearch.setOnClickListener { runFullSearch() }
        sb.etSearchQuery.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH) {
                runFullSearch()
                true
            } else false
        }

        dialog.show()
    }

    private fun showSettingsSheet() {
        val dialog = BottomSheetDialog(this)
        val st = DialogSettingsSheetBinding.inflate(layoutInflater)
        dialog.setContentView(st.root)

        st.switchSetSmoothing.isChecked = repo.isGpsSmoothingEnabled()
        st.switchKeepScreenOn.isChecked = repo.isKeepScreenOn()
        st.switchShowAccCircle.isChecked = repo.isShowAccuracyCircle()
        st.switchShowWpLabels.isChecked = repo.isShowWaypointLabels()

        when (repo.getGpsIntervalMs()) {
            1000L -> st.toggleGpsInterval.check(st.btnInterval1000.id)
            2000L -> st.toggleGpsInterval.check(st.btnInterval2000.id)
            else -> st.toggleGpsInterval.check(st.btnInterval500.id)
        }

        fun refreshCacheInfo() {
            val mb = repo.getTileCacheSizeBytes() / (1024.0 * 1024.0)
            st.tvCacheSizeInfo.text = String.format(Locale.US, "Занято кэшем подложки: %.1f МБ", mb)
        }
        refreshCacheInfo()

        st.switchSetSmoothing.setOnCheckedChangeListener { _, checked ->
            repo.setGpsSmoothingEnabled(checked)
            locationEngine.smoothingEnabled = checked
            updateFilterBadgeUi()
        }

        st.toggleGpsInterval.addOnButtonCheckedListener { _, checkedId, isChecked ->
            if (!isChecked) return@addOnButtonCheckedListener
            val interval = when (checkedId) {
                st.btnInterval1000.id -> 1000L
                st.btnInterval2000.id -> 2000L
                else -> 500L
            }
            repo.setGpsIntervalMs(interval)
            locationEngine.gpsIntervalMs = interval
            if (ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.ACCESS_FINE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED
            ) {
                locationEngine.start()
            }
        }

        st.switchKeepScreenOn.setOnCheckedChangeListener { _, checked ->
            repo.setKeepScreenOn(checked)
            applySettingsToMapAndWindow()
        }

        st.switchShowAccCircle.setOnCheckedChangeListener { _, checked ->
            repo.setShowAccuracyCircle(checked)
            applySettingsToMapAndWindow()
        }

        st.switchShowWpLabels.setOnCheckedChangeListener { _, checked ->
            repo.setShowWaypointLabels(checked)
            applySettingsToMapAndWindow()
        }

        st.btnDownloadOfflineArea.setOnClickListener {
            dialog.dismiss()
            startOfflineAreaDownload()
        }

        st.btnClearTileCache.setOnClickListener {
            AlertDialog.Builder(this)
                .setTitle("Очистить кэш подложки?")
                .setMessage("Удалятся только скачанные квадраты спутника/карты. Ваши карты глубин и точки останутся нетронутыми.")
                .setPositiveButton("Очистить") { _, _ ->
                    ioExecutor.execute {
                        repo.clearTileCache()
                        runOnUiThread {
                            refreshCacheInfo()
                            Toast.makeText(this, "Кэш подложки очищен", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
                .setNegativeButton("Отмена", null)
                .show()
        }

        dialog.show()
    }

    private fun startOfflineAreaDownload() {
        val map = binding.mapView
        val bbox = map.boundingBox
        val curZoom = map.zoomLevelDouble.toInt()
        val minZoom = curZoom.coerceIn(10, 14)
        val maxZoom = (curZoom + 3).coerceIn(14, 17)

        val cacheManager = try {
            CacheManager(map)
        } catch (_: TileSourcePolicyException) {
            AlertDialog.Builder(this)
                .setTitle("Ограничение источника «${baseMapType.label}»")
                .setMessage("Текущий слой «${baseMapType.label}» запрещает массовую предзагрузку. Переключите подложку на «Спутник» — она скачивается для офлайна без ограничений.")
                .setPositiveButton("Переключить на Спутник") { _, _ ->
                    baseMapType = BaseMapType.SATELLITE
                    repo.setBaseMapType(baseMapType)
                    map.setTileSource(MapSources.getTileSource(baseMapType))
                    binding.btnBaseMap.text = baseMapType.label
                    startOfflineAreaDownload()
                }
                .setNegativeButton("Отмена", null)
                .show()
            return
        }

        val tileCount = cacheManager.possibleTilesInArea(bbox, minZoom, maxZoom)
        if (tileCount > 2500) {
            AlertDialog.Builder(this)
                .setTitle("Слишком большая область")
                .setMessage("Выбрано $tileCount тайлов. Приблизьте карту ближе к нужному озеру (чтобы было до 2500 тайлов) и повторите.")
                .setPositiveButton("Понятно", null)
                .show()
            return
        }

        AlertDialog.Builder(this)
            .setTitle("Скачать участок офлайн")
            .setMessage("Слой: ${baseMapType.label}\nЗумы: $minZoom–$maxZoom\nТайлов к загрузке: ~$tileCount\n\nСкачать сейчас?")
            .setPositiveButton("Скачать") { _, _ ->
                cacheManager.downloadAreaAsync(
                    this,
                    bbox,
                    minZoom,
                    maxZoom,
                    object : CacheManager.CacheManagerCallback {
                        override fun onTaskComplete() {
                            Toast.makeText(
                                this@MainActivity,
                                "Область сохранена для офлайн-работы!",
                                Toast.LENGTH_LONG
                            ).show()
                        }

                        override fun updateProgress(
                            progress: Int,
                            currentZoomLevel: Int,
                            zoomMin: Int,
                            zoomMax: Int
                        ) = Unit

                        override fun downloadStarted() = Unit

                        override fun setPossibleTilesInArea(total: Int) = Unit

                        override fun onTaskFailed(errors: Int) {
                            Toast.makeText(
                                this@MainActivity,
                                "Загрузка завершена с ошибками ($errors тайлов пропущено)",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                    }
                )
            }
            .setNegativeButton("Отмена", null)
            .show()
    }

    private fun startNavigatingTo(wp: Waypoint) {
        userGpsOverlay.targetWaypoint = wp
        waypointOverlay.selectedWaypointId = wp.id
        currentGps?.let { updateNavBanner(wp, it) } ?: run {
            binding.navBanner.visibility = View.VISIBLE
            binding.tvNavTarget.text = "→ ${wp.name} (ожидание GPS)"
        }
        binding.mapView.invalidate()
    }

    override fun onResume() {
        super.onResume()
        binding.mapView.onResume()
        if (ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
        ) {
            locationEngine.start()
        }
    }

    override fun onPause() {
        super.onPause()
        binding.mapView.onPause()
        locationEngine.stop()
    }

    override fun onDestroy() {
        super.onDestroy()
        depthOverlay.clear()
        ioExecutor.shutdown()
    }

    private class DepthLayerAdapter(
        private val items: List<DepthLayer>,
        private val onToggle: (DepthLayer, Boolean) -> Unit,
        private val onFocus: (DepthLayer) -> Unit,
        private val onEditCalib: (DepthLayer) -> Unit,
        private val onDelete: (DepthLayer) -> Unit
    ) : RecyclerView.Adapter<DepthLayerAdapter.VH>() {

        class VH(val binding: ItemDepthLayerBinding) : RecyclerView.ViewHolder(binding.root)

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH =
            VH(ItemDepthLayerBinding.inflate(LayoutInflater.from(parent.context), parent, false))

        override fun getItemCount(): Int = items.size

        override fun onBindViewHolder(holder: VH, position: Int) {
            val layer = items[position]
            with(holder.binding) {
                tvLayerTitle.text = layer.name
                tvLayerSubtitle.text = if (layer.isCalibrated) {
                    "Привязана (${layer.controlPoints.size} т.)"
                } else {
                    "Не привязана — нажмите «Привязка»"
                }
                switchLayerVisible.setOnCheckedChangeListener(null)
                switchLayerVisible.isChecked = layer.visible
                switchLayerVisible.setOnCheckedChangeListener { _, isChecked ->
                    onToggle(layer, isChecked)
                }
                root.setOnClickListener { onFocus(layer) }
                btnEditCalib.setOnClickListener { onEditCalib(layer) }
                btnDeleteLayer.setOnClickListener { onDelete(layer) }
            }
        }
    }

    private class SearchResultAdapter(
        private val items: List<SearchResult>,
        private val onClick: (SearchResult) -> Unit
    ) : RecyclerView.Adapter<SearchResultAdapter.VH>() {

        class VH(val binding: ItemSearchResultBinding) : RecyclerView.ViewHolder(binding.root)

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH =
            VH(ItemSearchResultBinding.inflate(LayoutInflater.from(parent.context), parent, false))

        override fun getItemCount(): Int = items.size

        override fun onBindViewHolder(holder: VH, position: Int) {
            val item = items[position]
            with(holder.binding) {
                tvSearchTitle.text = item.title
                tvSearchSubtitle.text = item.subtitle
                tvSearchBadge.text = item.badge
                root.setOnClickListener { onClick(item) }
            }
        }
    }

    private class WaypointAdapter(
        private val items: List<Waypoint>,
        private val currentGps: GnssSnapshot?,
        private val onFocus: (Waypoint) -> Unit,
        private val onNavigate: (Waypoint) -> Unit,
        private val onDelete: (Waypoint) -> Unit
    ) : RecyclerView.Adapter<WaypointAdapter.VH>() {

        class VH(val binding: ItemWaypointBinding) : RecyclerView.ViewHolder(binding.root)

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH =
            VH(ItemWaypointBinding.inflate(LayoutInflater.from(parent.context), parent, false))

        override fun getItemCount(): Int = items.size

        override fun onBindViewHolder(holder: VH, position: Int) {
            val wp = items[position]
            with(holder.binding) {
                viewWpColor.setBackgroundColor(wp.category.colorInt)
                val depthSuffix = wp.depthMeters?.let { String.format(Locale.US, " (%.1f м)", it) } ?: ""
                tvWpTitle.text = "${wp.name}$depthSuffix"
                val distSuffix = currentGps?.let {
                    val d = GeoMath.distanceMeters(it.latitude, it.longitude, wp.latitude, wp.longitude)
                    " • ${GeoMath.formatDistance(d)}"
                } ?: ""
                tvWpMeta.text = "${wp.category.label}$distSuffix"
                root.setOnClickListener { onFocus(wp) }
                btnWpNavigate.setOnClickListener { onNavigate(wp) }
                btnWpDelete.setOnClickListener { onDelete(wp) }
            }
        }
    }
}
