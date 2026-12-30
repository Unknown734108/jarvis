package com.jarvis.phone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Single-shot, user-consented screen capture compliant with Android 14–16
 * MediaProjection rules:
 *   - Must be launched ONLY with a fresh user-consent Intent (`RESULT_OK` + data).
 *   - Always shows a visible foreground privacy notification while active.
 *   - Registers `MediaProjection.Callback.onStop()` before creating VirtualDisplay.
 *   - Releases VirtualDisplay, ImageReader, and MediaProjection immediately after
 *     capturing ONE frame (single-use token semantics).
 *   - Never bypasses FLAG_SECURE or captures silently.
 */
class ScreenCaptureService : Service() {
    companion object {
        private const val CHANNEL_ID = "astra_screen_capture"
        private const val NOTIFICATION_ID = 7410
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_RESULT_DATA = "result_data"
        private const val CAPTURE_TIMEOUT_MS = 3_000L

        @Volatile
        var lastCaptureJpeg: ByteArray? = null
            private set

        @Volatile
        var lastStatus: String = "idle"
            private set

        fun clearLastCapture() {
            lastCaptureJpeg = null
            lastStatus = "cleared"
        }
    }

    private var projection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private val finished = AtomicBoolean(false)
    private val handler = Handler(Looper.getMainLooper())

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureChannel()
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, 0) ?: 0
        @Suppress("DEPRECATION")
        val data = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            intent?.getParcelableExtra(EXTRA_RESULT_DATA)
        }
        if (resultCode == 0 || data == null) {
            lastStatus = "consent_missing"
            teardown()
            return START_NOT_STICKY
        }

        captureOnce(resultCode, data)
        return START_NOT_STICKY
    }

    private fun captureOnce(resultCode: Int, data: Intent) {
        finished.set(false)
        lastStatus = "capturing"
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val proj = mgr.getMediaProjection(resultCode, data)
        if (proj == null) {
            lastStatus = "projection_unavailable"
            teardown()
            return
        }
        projection = proj
        proj.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                if (!finished.get()) lastStatus = "revoked"
                teardown()
            }
        }, handler)

        val metrics = resources.displayMetrics
        val width = metrics.widthPixels.coerceAtLeast(1)
        val height = metrics.heightPixels.coerceAtLeast(1)
        val density = metrics.densityDpi

        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        imageReader = reader
        reader.setOnImageAvailableListener({ r ->
            if (!finished.compareAndSet(false, true)) return@setOnImageAvailableListener
            val image = r.acquireLatestImage()
            if (image != null) {
                try {
                    val plane = image.planes[0]
                    val rowStride = plane.rowStride
                    val pixelStride = plane.pixelStride
                    val rowPadding = rowStride - pixelStride * width
                    val rawBmp = Bitmap.createBitmap(
                        width + rowPadding / pixelStride,
                        height,
                        Bitmap.Config.ARGB_8888,
                    )
                    rawBmp.copyPixelsFromBuffer(plane.buffer)
                    val cropped = Bitmap.createBitmap(rawBmp, 0, 0, width, height)
                    val out = ByteArrayOutputStream()
                    cropped.compress(Bitmap.CompressFormat.JPEG, 78, out)
                    lastCaptureJpeg = out.toByteArray()
                    lastStatus = "captured"
                    rawBmp.recycle()
                    cropped.recycle()
                } finally {
                    image.close()
                }
            } else {
                lastStatus = "empty_frame"
            }
            teardown()
        }, handler)

        virtualDisplay = proj.createVirtualDisplay(
            "ASTRA_SingleShot",
            width,
            height,
            density,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            handler,
        )

        handler.postDelayed({
            if (finished.compareAndSet(false, true)) {
                lastStatus = "timeout"
                teardown()
            }
        }, CAPTURE_TIMEOUT_MS)
    }

    private fun teardown() {
        handler.removeCallbacksAndMessages(null)
        runCatching { virtualDisplay?.release() }
        virtualDisplay = null
        runCatching { imageReader?.close() }
        imageReader = null
        runCatching { projection?.stop() }
        projection = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        teardown()
        super.onDestroy()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            val ch = NotificationChannel(
                CHANNEL_ID,
                "ASTRA Screen Capture",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Visible while ASTRA captures a single user-approved screenshot."
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(): Notification =
        NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle("ASTRA is capturing one screen frame")
            .setContentText("Single-shot capture stops automatically.")
            .setOngoing(true)
            .build()
}
