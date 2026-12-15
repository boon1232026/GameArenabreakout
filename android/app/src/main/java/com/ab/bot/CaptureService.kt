package com.ab.bot

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import java.io.ByteArrayOutputStream

// Screen capture via MediaProjection — latest frame kept as PNG bytes for /screenshot.png
class CaptureService : Service() {

    companion object {
        const val EXTRA_CODE = "resultCode"
        const val EXTRA_DATA = "resultData"
        @Volatile var latestPng: ByteArray? = null
            private set
        @Volatile var running = false
            private set
        @Volatile var lastError = ""
            private set
        @Volatile var frameCount = 0L
            private set
    }

    private var projection: MediaProjection? = null
    private var reader: ImageReader? = null
    private var thread: HandlerThread? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val channel = NotificationChannel("ab_capture", "Screen capture", NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        val notification = Notification.Builder(this, "ab_capture")
            .setContentTitle("AB Bot")
            .setContentText("กำลังจับภาพหน้าจอ")
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .build()
        startForeground(2, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)

        val hasConsent = intent?.hasExtra(EXTRA_CODE) == true
        val code = intent?.getIntExtra(EXTRA_CODE, 0) ?: 0
        val data: Intent? = if (Build.VERSION.SDK_INT >= 33) {
            intent?.getParcelableExtra(EXTRA_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION") intent?.getParcelableExtra(EXTRA_DATA)
        }
        if (hasConsent && data != null) {
            try {
                startCapture(code, data)
            } catch (e: Exception) {
                lastError = "${e.javaClass.simpleName}: ${e.message}"
                running = false
            }
        } else {
            lastError = "missing consent data (hasConsent=$hasConsent, code=$code, data=$data)"
        }
        return START_STICKY
    }

    private fun startCapture(code: Int, data: Intent) {
        val manager = getSystemService(MediaProjectionManager::class.java)
        projection = manager.getMediaProjection(code, data)
        val metrics = resources.displayMetrics
        val width = metrics.widthPixels
        val height = metrics.heightPixels
        thread = HandlerThread("capture").apply { start() }
        val handler = Handler(thread!!.looper)
        reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        reader!!.setOnImageAvailableListener({ r ->
            val image = r.acquireLatestImage() ?: return@setOnImageAvailableListener
            try {
                latestPng = toPng(image, width, height)
                frameCount++
            } catch (e: Exception) {
                lastError = "frame: ${e.message}"
            } finally {
                image.close()
            }
        }, handler)
        projection!!.createVirtualDisplay(
            "ab_bot", width, height, metrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader!!.surface, null, handler
        )
        running = true
    }

    private fun toPng(image: android.media.Image, width: Int, height: Int): ByteArray? {
        val plane = image.planes[0]
        val buffer = plane.buffer
        val rowStride = plane.rowStride
        val pixelStride = plane.pixelStride
        val paddedWidth = width + (rowStride - pixelStride * width) / pixelStride
        val bitmap = Bitmap.createBitmap(paddedWidth, height, Bitmap.Config.ARGB_8888)
        buffer.rewind()
        bitmap.copyPixelsFromBuffer(buffer)
        val cropped = if (paddedWidth == width) bitmap else Bitmap.createBitmap(bitmap, 0, 0, width, height)
        val stream = ByteArrayOutputStream()
        cropped.compress(Bitmap.CompressFormat.PNG, 80, stream)
        if (cropped != bitmap) bitmap.recycle()
        return stream.toByteArray()
    }

    override fun onDestroy() {
        running = false
        reader?.setOnImageAvailableListener(null, null)
        reader?.close()
        projection?.stop()
        thread?.quitSafely()
        super.onDestroy()
    }
}
