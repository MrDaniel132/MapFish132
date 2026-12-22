package by.mapfish.depth

import android.app.Application
import org.osmdroid.config.Configuration
import java.io.File

class MapFishApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val config = Configuration.getInstance()
        config.userAgentValue = "$packageName/1.0"
        val basePath = File(filesDir, "osmdroid").apply { mkdirs() }
        // Store tiles in filesDir so Android does not auto-purge offline maps under cache pressure.
        val tileCache = File(filesDir, "osmdroid_tiles").apply { mkdirs() }
        config.osmdroidBasePath = basePath
        config.osmdroidTileCache = tileCache
        // Keep up to 1 GB of viewed/downloaded map tiles cached for offline use on water.
        config.tileFileSystemCacheMaxBytes = 1024L * 1024L * 1024L
        config.tileFileSystemCacheTrimBytes = 850L * 1024L * 1024L
        config.tileDownloadThreads = 4
        config.tileFileSystemThreads = 2
    }
}
