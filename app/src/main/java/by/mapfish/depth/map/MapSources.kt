package by.mapfish.depth.map

import by.mapfish.depth.model.BaseMapType
import org.osmdroid.tileprovider.tilesource.OnlineTileSourceBase
import org.osmdroid.tileprovider.tilesource.TileSourceFactory
import org.osmdroid.util.MapTileIndex

object MapSources {

    val ESRI_WORLD_IMAGERY: OnlineTileSourceBase = object : OnlineTileSourceBase(
        "EsriWorldImagery",
        0,
        19,
        256,
        ".jpg",
        arrayOf("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/")
    ) {
        override fun getTileURLString(pMapTileIndex: Long): String {
            val z = MapTileIndex.getZoom(pMapTileIndex)
            val y = MapTileIndex.getY(pMapTileIndex)
            val x = MapTileIndex.getX(pMapTileIndex)
            return "$baseUrl$z/$y/$x"
        }
    }

    fun getTileSource(type: BaseMapType) = when (type) {
        BaseMapType.SATELLITE -> ESRI_WORLD_IMAGERY
        BaseMapType.OSM -> TileSourceFactory.MAPNIK
        BaseMapType.TOPO -> TileSourceFactory.OpenTopo
    }
}
