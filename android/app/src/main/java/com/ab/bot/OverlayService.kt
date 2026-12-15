package com.ab.bot

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.graphics.PixelFormat
import android.os.IBinder
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView

class OverlayService : Service() {

    private lateinit var windowManager: WindowManager
    private var panel: View? = null
    private var params: WindowManager.LayoutParams? = null

    companion object {
        @Volatile var running = false
            private set
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = true
        windowManager = getSystemService(WindowManager::class.java)
        startForegroundWithNotification()
        addPanel()
        BotAccessibilityService.statusListener = { message ->
            panel?.findViewById<TextView>(R.id.overlay_status)?.text = "AB Bot · $message"
        }
    }

    override fun onDestroy() {
        running = false
        panel?.let { windowManager.removeView(it) }
        panel = null
        BotAccessibilityService.statusListener = null
        super.onDestroy()
    }

    private fun startForegroundWithNotification() {
        val channel = NotificationChannel("ab_bot", getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        val openApp = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        val notification = Notification.Builder(this, "ab_bot")
            .setContentTitle("AB Bot")
            .setContentText("แผงควบคุมลอยอยู่บนหน้าจอ")
            .setContentIntent(openApp)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .build()
        startForeground(1, notification)
    }

    private fun addPanel() {
        if (panel != null) return
        val view = LayoutInflater.from(this).inflate(R.layout.overlay_panel, null)
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
            PixelFormat.TRANSLUCENT
        )
        lp.x = 20
        lp.y = 120
        lp.gravity = android.view.Gravity.TOP or android.view.Gravity.START

        view.findViewById<Button>(R.id.overlay_start).setOnClickListener {
            BotAccessibilityService.startLogin(this)
        }
        view.findViewById<Button>(R.id.overlay_stop).setOnClickListener {
            BotAccessibilityService.stopLogin()
        }

        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        view.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.rawX; downY = event.rawY
                    startX = lp.x; startY = lp.y
                    false
                }
                MotionEvent.ACTION_MOVE -> {
                    lp.x = startX + (event.rawX - downX).toInt()
                    lp.y = startY + (event.rawY - downY).toInt()
                    windowManager.updateViewLayout(view, lp)
                    true
                }
                else -> false
            }
        }

        windowManager.addView(view, lp)
        panel = view
        params = lp
    }
}
