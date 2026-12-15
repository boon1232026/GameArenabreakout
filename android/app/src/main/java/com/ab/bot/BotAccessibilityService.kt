package com.ab.bot

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

class BotAccessibilityService : AccessibilityService() {

    private val handler = Handler(Looper.getMainLooper())

    companion object {
        @Volatile var instance: BotAccessibilityService? = null
            private set
        var statusListener: ((String) -> Unit)? = null

        fun isEnabled() = instance != null
        fun startLogin(context: android.content.Context) {
            instance?.engine?.start(context.applicationContext)
        }
        fun stopLogin() = instance?.engine?.stop()
    }

    val engine by lazy { LoginEngine(this) { message -> statusListener?.invoke(message) } }

    private val poller = object : Runnable {
        override fun run() {
            engine.tick(rootInActiveWindow)
            handler.postDelayed(this, BotConfig.POLL_MS)
        }
    }

    override fun onServiceConnected() {
        instance = this
        handler.post(poller)
        statusListener?.invoke("service พร้อม")
    }

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        instance = null
        handler.removeCallbacks(poller)
        return super.onUnbind(intent)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event != null && engine.state == LoginEngine.State.RUNNING) {
            engine.tick(rootInActiveWindow)
        }
    }

    override fun onInterrupt() = Unit

    fun click(node: LoginEngine.Node) {
        if (!node.info.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
            tapAt(node.bounds.centerX().toFloat(), node.bounds.centerY().toFloat())
        }
    }

    @Volatile var lastGestureResult = ""

    private fun gesture(description: GestureDescription) {
        val accepted = dispatchGesture(description, object : GestureResultCallback() {
            override fun onCompleted(gestureDescription: GestureDescription?) {
                lastGestureResult = "completed"
            }
            override fun onCancelled(gestureDescription: GestureDescription?) {
                lastGestureResult = "cancelled"
            }
        }, null)
        if (!accepted) lastGestureResult = "dispatch_rejected"
    }

    fun tapAt(x: Float, y: Float) {
        val path = Path().apply { moveTo(x, y) }
        gesture(GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 60))
            .build())
    }

    fun tapHuman(x: Float, y: Float) {
        val rnd = java.util.Random()
        fun j(max: Float) = (rnd.nextFloat() * 2f - 1f) * max
        val tx = x + j(4f)
        val ty = y + j(4f)
        val sx = tx + j(7f)
        val sy = ty + j(7f)
        val mx = (sx + tx) / 2f + j(4f)
        val my = (sy + ty) / 2f + j(4f)
        val path = Path().apply {
            moveTo(sx, sy)
            quadTo(mx, my, tx, ty)
        }
        val dur = 90 + rnd.nextInt(70)
        gesture(GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, dur.toLong()))
            .build())
    }

    fun swipe(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long) {
        val path = Path().apply { moveTo(x1, y1); lineTo(x2, y2) }
        gesture(GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, durationMs))
            .build())
    }

    fun key(code: String) {
        when (code.lowercase()) {
            "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "recents", "recent" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            "notifications" -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
        }
    }

    fun typeIntoFocused(value: String) {
        val root = rootInActiveWindow ?: return
        val focused = findFocusedEditable(root)
        if (focused != null) {
            val node = nodeOf(focused)
            if (node != null) setText(node, value)
            focused.recycle()
        }
        root.recycle()
    }

    private fun findFocusedEditable(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (node.isEditable && node.isFocused) return node
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { child ->
                val hit = findFocusedEditable(child)
                if (hit != null) return hit
            }
        }
        if (node.isEditable) return node
        return null
    }

    private fun nodeOf(info: AccessibilityNodeInfo): LoginEngine.Node? {
        val rect = android.graphics.Rect()
        info.getBoundsInScreen(rect)
        return LoginEngine.Node(info, "", rect, info.isClickable, true)
    }

    fun setText(node: LoginEngine.Node, value: String) {
        node.info.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value)
        }
        if (!node.info.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
            pasteInto(node, value)
        }
    }

    private fun pasteInto(node: LoginEngine.Node, value: String) {
        val clipboard = getSystemService(android.content.ClipboardManager::class.java)
        clipboard?.setPrimaryClip(android.content.ClipData.newPlainText("ab_bot", value))
        node.info.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        node.info.performAction(AccessibilityNodeInfo.ACTION_PASTE)
    }
}
